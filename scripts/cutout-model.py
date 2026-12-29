"""Makes src-tauri/cutout/birefnet-lite.onnx: BiRefNet lite's own network (bin/models/birefnet-lite-fp16.onnx, MIT) with its
largest steps done some rows at a time. The same sums, but the most it holds at once goes from 4.2 GB to 0.4 GB.
It has no weights of its own: it points at their bytes inside the model file, which has to be the very one named in cutout.rs.
    python scripts/cutout-model.py <birefnet-lite-fp16.onnx> <birefnet-lite.onnx>        (needs onnx and numpy)"""
import os, sys
import numpy as np, onnx
from onnx import helper as h, numpy_helper as nh
from onnx.reference import ReferenceEvaluator

# The most one result of a step may take, worked out in 32-bit numbers.
MOST = 64 << 20

def in_rows(g):
    """Each deformable convolution (every pixel looks at kernel x kernel places the network picks) with results over MOST does
    everything after picking the places for some rows at a time, and the rows are joined at the end."""
    made = {o: n for n in g.node for o in n.output}
    value = lambda name: nh.to_array(made[name].attribute[0].t)
    lots = {}
    for name in sorted({n.name.rsplit("/", 1)[0] for n in g.node if n.op_type == "GatherND"}):
        # With what follows it (its bias, normalisation and Relu): the engine makes those one step with it, and rounds after.
        mine = [n for n in g.node if n.name.startswith(name.rsplit("/", 1)[0] + "/") and n.op_type != "Constant"]
        add = next(n for n in mine if n.op_type == "Add")  # the plain places + how far the network moves them
        weights = next(n for n in mine if n.op_type == "Mul").output[0]  # how much each place counts
        _, _, places, _, rows, across = value(add.input[0]).shape
        colours = next(s[2] for n in mine if n.op_type == "Reshape" and len(s := value(n.input[1])) == 5)
        at_once = MOST // int(places * colours * across * 4)
        if at_once >= rows: continue
        by_row = {add.input[0]: 4, add.input[1]: 4, weights: 2}
        after, again = set(by_row), []
        for n in mine:
            if weights not in n.output and after & set(n.input): again.append(n); after |= set(n.output)
        nodes = []
        for top in range(0, rows, at_once):
            some, tag, new = min(at_once, rows - top), f"/rows{top}", {}
            def const(what, a):
                nodes.append(h.make_node("Constant", [], [f"{name}{tag}/{what}"], value=nh.from_array(np.array(a, np.int64)))); return nodes[-1].output[0]
            for x, axis in by_row.items():
                nodes.append(h.make_node("Slice", [x, const(f"from{len(new)}", [top]), const(f"to{len(new)}", [top + some]), const(f"axis{len(new)}", [axis])], [x + tag], name=x + tag)); new[x] = x + tag
            for n in again:
                c = onnx.NodeProto(); c.CopyFrom(n); c.name += tag
                if n.op_type == "Reshape":
                    shape = value(n.input[1]).copy(); at = 4 if len(shape) == 6 else 2
                    assert shape[at] % rows == 0, (n.name, shape)
                    shape[at] = shape[at] // rows * some; c.input[1] = const(n.name.rsplit("/", 1)[1], shape)
                new.update({o: o + tag for o in n.output})
                c.input[:] = [new.get(x, x) for x in c.input]; c.output[:] = [new[x] for x in c.output]; nodes.append(c)
        end = again[-1].output[0]
        nodes.append(h.make_node("Concat", [f"{end}/rows{top}" for top in range(0, rows, at_once)], [end], axis=2, name=name + "/joined"))
        lots[again[-1].name] = nodes; lots.update({n.name: [] for n in again[:-1]})
        print(f"{name}: {places} places, {colours} colours, {at_once} of {rows} rows at a time")
    nodes = [new for n in g.node for new in lots.get(n.name, [n])]
    used = {x for n in nodes for x in n.input}
    del g.node[:]; g.node.extend(n for n in nodes if n.op_type != "Constant" or n.output[0] in used)
    return len(lots)

def sizes_first(m):
    """Works out the thousands of whole numbers that only say how big things are, which the engine did at every start (2 to 3 s).
    Sums with fractions are left to it: they'd be rounded another way here."""
    whole = (onnx.TensorProto.INT64, onnx.TensorProto.INT32, onnx.TensorProto.BOOL)
    g, known = m.graph, {}
    while True:
        # Each round makes more sizes known, and those the next round's.
        del g.value_info[:]
        size = {v.name: [d.dim_value for d in v.type.tensor_type.shape.dim] for v in [*onnx.shape_inference.infer_shapes(m).graph.value_info, *g.input]}
        before, rest = len(known), []
        for n in g.node:
            t = n.attribute[0].t if n.op_type == "Constant" else None
            if t is not None and t.data_type in whole: known[n.output[0]] = nh.to_array(t); continue
            if n.op_type == "Shape" and not n.attribute and all(size.get(n.input[0], [0])): known[n.output[0]] = np.array(size[n.input[0]], np.int64); continue
            if t is None and all(x in known or not x for x in n.input) and not (n.op_type == "Cast" and n.attribute[0].i not in whole):
                made = ReferenceEvaluator(n).run(None, {x: known[x] for x in n.input if x})
                if all(a.dtype in (np.int64, np.int32, np.bool_) and a.nbytes < 1 << 16 for a in made): known.update(zip(n.output, made)); continue
            rest.append(n)
        used = {x for n in rest for x in n.input}
        del g.node[:]
        g.node.extend(h.make_node("Constant", [], [x], value=nh.from_array(np.asarray(a))) for x, a in known.items() if x in used); g.node.extend(rest)
        if len(known) == before: return

def point_at(g, whole, file):
    """Numbers over 1 KB become an address in the model file."""
    big = [n for n in g.node if n.op_type == "Constant" and len(n.attribute[0].t.raw_data) >= 1024]
    for n in big: t = g.initializer.add(); t.CopyFrom(n.attribute[0].t); t.name = n.output[0]; g.node.remove(n)
    for t in g.initializer:
        raw = t.raw_data; at = whole.find(raw) if len(raw) >= 1024 else -1
        if at < 0: continue
        t.ClearField("raw_data"); t.data_location = onnx.TensorProto.EXTERNAL
        for key, v in (("location", file), ("offset", at), ("length", len(raw))): e = t.external_data.add(); e.key, e.value = key, str(v)

if __name__ == "__main__":
    source, out = sys.argv[1:]
    whole = open(source, "rb").read(); m = onnx.load_from_string(whole)
    assert in_rows(m.graph), "nothing was split: is it the right model?"
    sizes_first(m)
    point_at(m.graph, whole, os.path.basename(source))
    m.doc_string = "BiRefNet lite (MIT, github.com/ZhengPeng7/BiRefNet), its largest steps some rows at a time (Craftora, scripts/cutout-model.py)"
    open(out, "wb").write(m.SerializeToString()); print(f"{len(m.graph.node)} nodes, {os.path.getsize(out) / 2**20:.1f} MB")
