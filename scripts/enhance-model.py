"""Turns Real-ESRGAN's small pictures-and-video network (SRVGGNetCompact, BSD-3-Clause, the official .pth) into ONNX for
Craftora: 8-bit RGB rows in and out (what FFmpeg's pipes carry), 16-bit floats inside. Its 4x result brought down to 1x or
2x by averaging is folded into the last layer, so the graphics card never makes or hands over the pixels nobody keeps."""
import collections, io, pickle, sys, zipfile
import numpy as np, onnx
from onnx import TensorProto as T, helper as h, numpy_helper as nh

class Safe(pickle.Unpickler):
    """Reads the weights only: nothing in the file can run."""
    def __init__(self, z, root, data): super().__init__(io.BytesIO(data)); self.z, self.root = z, root
    def find_class(self, module, name):
        if (module, name) == ("collections", "OrderedDict"): return collections.OrderedDict
        if (module, name) == ("torch._utils", "_rebuild_tensor_v2"): return lambda s, off, size, stride, *_: np.lib.stride_tricks.as_strided(s[off:], size, [x * s.itemsize for x in stride]).copy()
        if module == "torch" and name in ("FloatStorage", "HalfStorage"): return np.float32 if name[0] == "F" else np.float16
        raise pickle.UnpicklingError(f"not allowed: {module}.{name}")
    def persistent_load(self, pid): return np.frombuffer(self.z.read(f"{self.root}/data/{pid[2]}"), pid[1])

def weights(path):
    z = zipfile.ZipFile(path); name = next(n for n in z.namelist() if n.endswith("/data.pkl"))
    d = Safe(z, name[:-9], z.read(name)).load(); return d.get("params", d.get("params_ema", d))

def build(w, factor, out, half=True):
    n = 1 + max(int(k.split(".")[1]) for k in w); F = T.FLOAT16 if half else T.FLOAT; f = np.float16 if half else np.float32
    init, nodes = [], []
    const = lambda name, a: (init.append(nh.from_array(np.asarray(a), name)), name)[1]
    def heavy(name, a):
        if half: return const(name, a.astype(np.float16))
        return add("Cast", [const(name + "h", a.astype(np.float16))], name, to=F)
    add = lambda op, i, o, **k: (nodes.append(h.make_node(op, i, [o], **k)), o)[1]
    x = add("Transpose", ["image"], "chw", perm=[0, 3, 1, 2])
    x = add("Cast", [x], "real", to=F)
    x00 = x0 = x = add("Mul", [x, const("per255", f(1 / 255))], "x0")
    for i in range(0, n, 2):
        W, B = w[f"body.{i}.weight"], w[f"body.{i}.bias"]
        if i == n - 1 and factor < 4:
            # The 16 shares of each pixel (4x4, by colour) averaged into factor x factor.
            step = 4 // factor; M = np.zeros((3 * factor * factor, 48), np.float64)
            for c in range(3):
                for y in range(4):
                    for z in range(4): M[c * factor * factor + (y // step) * factor + z // step, c * 16 + y * 4 + z] = 1 / step ** 2
            W, B = np.tensordot(M, W, 1), M @ B
        x = add("Conv", [x, heavy(f"w{i}", W), heavy(f"b{i}", B)], f"c{i}", kernel_shape=[3, 3], pads=[1, 1, 1, 1])
        if i < n - 1: x = add("PRelu", [x, heavy(f"p{i}", w[f"body.{i + 1}.weight"].reshape(-1, 1, 1))], f"a{i}")
    if factor > 1:
        x = add("DepthToSpace", [x], "grown", blocksize=factor, mode="CRD")
        x0 = add("Resize", [x0, "", const("scales", np.array([1, 1, factor, factor], np.float32))], "base", mode="nearest", coordinate_transformation_mode="asymmetric", nearest_mode="floor")
    x = add("Clip", [add("Add", [x, x0], "sum"), const("zero", f(0)), const("one", f(1))], "kept")
    plain = x00 if factor == 1 else add("Clip", [add("Resize", [x00, "", "scales"], "smooth", mode="linear", coordinate_transformation_mode="half_pixel"), "zero", "one"], "plain")
    much = add("Cast", ["strength"], "much", to=F)
    x = add("Add", [plain, add("Mul", [add("Sub", [x, plain], "change"), much], "part")], "mixed")
    x = add("Add", [add("Mul", [x, const("by255", f(255))], "scaled"), const("half", f(0.5))], "rounded")
    x = add("Cast", [x], "bytes", to=T.UINT8)
    add("Transpose", [x], "result", perm=[0, 2, 3, 1])
    g = h.make_graph(nodes, "enhance", [h.make_tensor_value_info("image", T.UINT8, [1, "h", "w", 3]), h.make_tensor_value_info("strength", T.FLOAT, [1])], [h.make_tensor_value_info("result", T.UINT8, [1, "H", "W", 3])], init)
    m = h.make_model(g, opset_imports=[h.make_opsetid("", 17)], ir_version=8, producer_name="Craftora"); onnx.checker.check_model(m); onnx.save(m, out)

if __name__ == "__main__":
    a, b, v = (weights(f"in/{n}.pth") for n in ("realesr-general-x4v3", "realesr-general-wdn-x4v3", "realesr-animevideov3"))
    # As the official script's "denoise strength": the plain and the noise-keeping weights mixed.
    mix = lambda s: {k: s * a[k].astype(np.float64) + (1 - s) * b[k] for k in a}
    for f in (1, 2):
        build(mix(1.0), f, f"out2/enhance-{f}x.onnx"); build(mix(1.0), f, f"out2/enhance-{f}x-cpu.onnx", half=False)
