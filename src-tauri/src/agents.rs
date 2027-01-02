//! The assistant's link to AI already on this PC, used instead of an API key: agent programs
//! (Claude Code, Codex, Gemini CLI, Antigravity), run once per step with the conversation as text
//! (`src/assistant/agentText.ts`) and their file and command tools blocked, and local AI servers
//! that take ChatGPT's request shape: whatever answers like one on this PC (Ollama, LM Studio, Jan,
//! llama.cpp…). The UI only names a program; which file runs, and with which options, is decided here.

use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::assistant::ModelInfo;

/// The longest one step may take before the program is stopped (local models can be slow too).
const STEP_LIMIT: Duration = Duration::from_secs(300);
/// The longest a program may take to list its models (they ask their service).
const LIST_LIMIT: Duration = Duration::from_secs(60);

/// Replaces Claude Code's own coding instructions; the real ones are in the prompt.
const CLAUDE_SYSTEM: &str = "You are the editing assistant inside Craftora, a video editor. Follow the instructions in the message and reply in the JSON format it asks for.";

/// A local AI app that is often installed with its server off, so it's listed then too.
struct App {
    name: &'static str,
    /// Its server's usual address.
    address: &'static str,
    /// What starts its server: a folder's variable, the program in it, and its options.
    starter: (&'static str, &'static str, &'static [&'static str]),
}

const APPS: [App; 2] = [
    App { name: "LM Studio", address: "http://127.0.0.1:1234/v1", starter: ("USERPROFILE", ".lmstudio\\bin\\lms.exe", &["server", "start"]) },
    App { name: "Ollama", address: "http://127.0.0.1:11434/v1", starter: ("LOCALAPPDATA", "Programs\\Ollama\\ollama app.exe", &[]) },
];

impl App {
    fn starter(&self) -> Option<PathBuf> {
        let (var, file, _) = self.starter;
        std::env::var_os(var).map(|dir| PathBuf::from(dir).join(file)).filter(|file| file.is_file())
    }
}

/// LM Studio's own setting for who may reach its server, when it's more than this PC: started without saying so, it
/// would be set back to this PC only.
fn lm_studio_reach() -> Option<String> {
    let file = PathBuf::from(std::env::var_os("USERPROFILE")?).join(".lmstudio\\.internal\\http-server-config.json");
    let settings: Value = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
    settings["networkInterface"].as_str().filter(|reach| *reach != "127.0.0.1").map(str::to_string)
}

/// Local AI apps by how their program's file name begins; any other is named by its port.
const NAMES: [(&str, &str); 10] = [
    ("lm studio", "LM Studio"),
    ("llmster", "LM Studio"),
    ("ollama", "Ollama"),
    ("jan", "Jan"),
    ("cortex", "Jan"),
    ("gpt4all", "GPT4All"),
    ("koboldcpp", "KoboldCpp"),
    ("llama-server", "llama.cpp"),
    ("msty", "Msty"),
    ("lemonade", "Lemonade"),
];

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Program {
    Claude,
    Codex,
    GeminiCli,
    Antigravity,
}

impl Program {
    const ALL: [Program; 4] = [Program::Claude, Program::Codex, Program::GeminiCli, Program::Antigravity];

    /// As the UI names it (the serde name).
    fn id(self) -> &'static str {
        match self {
            Program::Claude => "claude",
            Program::Codex => "codex",
            Program::GeminiCli => "gemini-cli",
            Program::Antigravity => "antigravity",
        }
    }

    fn name(self) -> &'static str {
        match self {
            Program::Claude => "Claude Code",
            Program::Codex => "Codex",
            Program::GeminiCli => "Gemini CLI",
            Program::Antigravity => "Antigravity",
        }
    }

    /// Its file names: the installer's own, then npm's launcher.
    fn files(self) -> &'static [&'static str] {
        match self {
            Program::Claude => &["claude.exe", "claude.cmd"],
            Program::Codex => &["codex.exe", "codex.cmd"],
            Program::GeminiCli => &["gemini.exe", "gemini.cmd"],
            Program::Antigravity => &["agy.exe"],
        }
    }

    /// Where its installer puts it, for when that folder isn't on Craftora's PATH (it was
    /// installed after signing in to Windows).
    fn usual_dirs(self) -> Vec<PathBuf> {
        let under = |var: &str, rest: &str| std::env::var_os(var).map(|dir| PathBuf::from(dir).join(rest));
        match self {
            Program::Claude => under("USERPROFILE", ".local\\bin"),
            Program::Codex | Program::GeminiCli => under("APPDATA", "npm"),
            Program::Antigravity => under("LOCALAPPDATA", "agy\\bin"),
        }
        .into_iter()
        .collect()
    }

    fn find(self) -> Option<PathBuf> {
        let path = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect::<Vec<_>>()).unwrap_or_default();
        path.into_iter()
            .chain(self.usual_dirs())
            .flat_map(|dir| self.files().iter().map(move |file| dir.join(file)))
            .find(|file| file.is_file())
    }

    /// One answer, nothing saved, own tools blocked: Claude Code's are switched off, Codex and
    /// Gemini CLI run read-only, Antigravity's print mode refuses commands and edits.
    fn args(self) -> Vec<&'static str> {
        match self {
            Program::Claude => vec![
                "-p",
                "--output-format",
                "json",
                "--tools",
                "",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--no-session-persistence",
                "--setting-sources",
                "",
                "--system-prompt",
                CLAUDE_SYSTEM,
            ],
            Program::Codex => vec!["exec", "--skip-git-repo-check", "--sandbox", "read-only", "--color", "never", "-"],
            Program::GeminiCli => vec!["--output-format", "json", "--approval-mode", "plan", "--extensions", "none", "-p", ""],
            Program::Antigravity => vec![
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--mode",
                "plan",
                "--disable-slash-commands",
                "-p",
                "",
            ],
        }
    }

    /// The option that picks the model, for programs that take one (Codex's models depend on the account, and it can't
    /// list them).
    fn model_option(self) -> Option<&'static str> {
        match self {
            Program::Claude | Program::Antigravity => Some("--model"),
            Program::GeminiCli => Some("-m"),
            Program::Codex => None,
        }
    }

    /// The models it can answer with besides its own setting. Its own is often the biggest and slowest: a smaller one
    /// answers an editing step much sooner. Claude Code takes an alias for the latest of each kind; Gemini CLI and
    /// Antigravity list theirs.
    fn models(self) -> Result<Vec<ModelInfo>, String> {
        let list: &[&str] = match self {
            Program::Claude => {
                return Ok([("haiku", "Haiku, smallest"), ("sonnet", "Sonnet, quick and smart"), ("opus", "Opus, best and slower")]
                    .map(|(id, label)| ModelInfo { id: id.into(), label: label.into() })
                    .into());
            }
            Program::Codex => return Ok(Vec::new()),
            Program::GeminiCli => &["--list-models"],
            Program::Antigravity => &["models"],
        };
        let (_, out, _) = start(self, list, "", LIST_LIMIT)?;
        Ok(listed_models(&out))
    }

    /// The prompt goes in through stdin: too long for a command line.
    fn input(self, prompt: &str) -> String {
        match self {
            Program::Antigravity => format!("{}\n", json!({ "event": "user", "message": { "content": prompt } })),
            _ => prompt.to_string(),
        }
    }

    /// The answer in the program's output, or what went wrong in its words; None if the output
    /// isn't what this program prints.
    fn reply(self, out: &str) -> Option<Result<String, String>> {
        let text = |v: &Value| v.as_str().map(str::to_string);
        match self {
            Program::Claude => {
                let answer = json_in(out)?;
                let result = text(&answer["result"])?;
                Some(if answer["is_error"].as_bool() == Some(true) { Err(result) } else { Ok(result) })
            }
            Program::GeminiCli => {
                let answer = json_in(out)?;
                match text(&answer["response"]) {
                    Some(response) => Some(Ok(response)),
                    None => text(&answer["error"]["message"]).map(Err),
                }
            }
            Program::Antigravity => {
                let result = out.lines().filter_map(|line| serde_json::from_str::<Value>(line).ok()).find(|v| v["event"] == "result")?;
                let result = &result["result"];
                if result["status"] == "SUCCESS" {
                    text(&result["response"]).map(Ok)
                } else {
                    Some(Err(text(&result["error"]).unwrap_or_else(|| "it stopped without answering".into())))
                }
            }
            Program::Codex => Some(out.trim()).filter(|t| !t.is_empty()).map(|t| Ok(t.to_string())),
        }
    }
}

/// The JSON object a program printed, after any warning lines before it.
fn json_in(out: &str) -> Option<Value> {
    let start = if out.starts_with('{') { 0 } else { out.find("\n{")? + 1 };
    serde_json::from_str(out[start..].trim()).ok()
}

/// Stops a program and whatever it started (npm's launchers start Node).
fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = Command::new("taskkill")
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
    let _ = child.kill();
}

fn read_all(mut pipe: impl Read + Send + 'static) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = pipe.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).into_owned()
    })
}

/// The models in a program's list: Gemini CLI prints "id (Name)" lines, Antigravity "id<TAB>Name". Its "auto" is the
/// program's own choice, already offered as its own model.
fn listed_models(out: &str) -> Vec<ModelInfo> {
    out.lines()
        .filter_map(|line| match line.split_once('\t') {
            Some((id, label)) => Some((id.trim(), label.trim())),
            None => line.strip_suffix(')').and_then(|l| l.split_once(" (")).filter(|_| !line.starts_with(char::is_whitespace)),
        })
        .filter(|(id, _)| *id != "auto" && model_name(id))
        .map(|(id, label)| {
            let quick = ["flash", "lite", "haiku"].iter().any(|k| id.contains(k));
            ModelInfo { id: id.into(), label: if quick { format!("{label}, quicker") } else { label.into() } }
        })
        .collect()
}

/// Only a model name's characters: it goes on the program's command line.
fn model_name(id: &str) -> bool {
    !id.is_empty() && id.len() < 100 && id.chars().all(|c| c.is_ascii_alphanumeric() || "-._".contains(c))
}

/// Runs `program` with `args` and `input` on stdin, stopped after `limit`: whether it ended well, its output and its
/// errors.
fn start(program: Program, args: &[&str], input: &str, limit: Duration) -> Result<(bool, String, String), String> {
    let name = program.name();
    let exe = program.find().ok_or_else(|| format!("{name} isn't installed on this PC any more."))?;
    // An empty folder of its own: nothing there to read or change, and no project rules to load.
    let dir = std::env::temp_dir().join("craftora-agent");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't start {name}: {e}"))?;
    let mut command = Command::new(&exe);
    command
        .args(args)
        .current_dir(&dir)
        // Set when Craftora was started from inside Claude Code; Claude Code then refuses to start.
        .env_remove("CLAUDECODE")
        // Gemini CLI only answers in a folder it's told to trust: this one is Craftora's own, and empty.
        .env("GEMINI_CLI_TRUST_WORKSPACE", "true")
        // No colours in what it prints: an error is shown as it is.
        .env("NO_COLOR", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().map_err(|e| format!("Couldn't start {name}: {e}"))?;
    // Ends with Craftora, and whatever it started (npm's launchers start Node), even if Craftora quits meanwhile.
    let _tied = crate::engine::tie(child.id());
    let input = input.to_string();
    let mut stdin = child.stdin.take().expect("piped");
    // Written on its own thread so a full output pipe can't stall it; dropping it closes stdin.
    std::thread::spawn(move || {
        let _ = stdin.write_all(input.as_bytes());
    });
    let out = read_all(child.stdout.take().expect("piped"));
    let err = read_all(child.stderr.take().expect("piped"));
    let deadline = Instant::now() + limit;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(100)),
            _ => {
                kill_tree(&mut child);
                return Err(format!("{name} took more than {} minutes to answer, so it was stopped.", limit.as_secs().div_ceil(60)));
            }
        }
    };
    Ok((status.success(), out.join().unwrap_or_default(), err.join().unwrap_or_default()))
}

/// One step: `prompt` to `program` (with `model`, or its own), its answer as text.
fn run(program: Program, prompt: &str, model: Option<&str>) -> Result<String, String> {
    let name = program.name();
    let mut args: Vec<&str> = program.args();
    if let (Some(option), Some(model)) = (program.model_option(), model) {
        if !model_name(model) {
            return Err(format!("{name} can't use the model \"{model}\"."));
        }
        args.extend([option, model]);
    }
    let (success, out, err) = start(program, &args, &program.input(prompt), STEP_LIMIT)?;
    match program.reply(&out) {
        Some(Ok(answer)) if success || !answer.is_empty() => Ok(answer),
        Some(Err(why)) => Err(format!("{name}: {why}")),
        _ => {
            let last = err.lines().chain(out.lines()).map(str::trim).rfind(|l| !l.is_empty()).unwrap_or("it stopped without answering");
            Err(format!("{name} couldn't answer: {}", last.chars().take(300).collect::<String>()))
        }
    }
}

/// One step: `prompt` to `program` (with `model`, or its own when absent), its answer as text.
#[tauri::command]
pub async fn agent_run(program: Program, prompt: String, model: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || run(program, &prompt, model.as_deref())).await.map_err(|e| e.to_string())?
}

/// The models `program` can use besides its own setting, quicker ones marked.
#[tauri::command]
pub async fn agent_models(program: Program) -> Result<Vec<ModelInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || program.models()).await.map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct Found {
    /// A program's id or a server's address.
    id: String,
    name: String,
    kind: &'static str,
    ready: bool,
    detail: String,
    /// Installed with its server off: `start_local_ai` turns it on.
    start: bool,
}

/// Runs one of Windows' own programs without a window.
fn windows_tool(file: &str, args: &[&str]) -> Option<String> {
    let mut command = Command::new(PathBuf::from(std::env::var_os("SystemRoot")?).join("System32").join(file));
    command.args(args).stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    Some(String::from_utf8_lossy(&command.output().ok()?.stdout).into_owned())
}

/// The ports that wait for this PC's own programs to connect, from `netstat -ano`: (host, port, process). Lines are told
/// apart by their empty other side (":0"), as the word for LISTENING is in Windows' language.
fn listening(netstat: &str) -> Vec<(&'static str, u16, u32)> {
    let mut ports: Vec<(&str, u16, u32)> = Vec::new();
    for line in netstat.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        let [_, here, there, .., pid] = fields[..] else { continue };
        let (Some((ip, port)), true) = (here.rsplit_once(':'), there.ends_with(":0")) else { continue };
        let host = match ip {
            "127.0.0.1" | "0.0.0.0" => "127.0.0.1",
            "[::1]" | "[::]" => "[::1]",
            _ => continue,
        };
        let (Ok(port), Ok(pid)) = (port.parse(), pid.parse()) else { continue };
        if !ports.iter().any(|p| p.1 == port) {
            ports.push((host, port, pid));
        }
    }
    ports
}

/// A program's file name without ".exe", in lower case; None for Windows' own services, which aren't ours to ask.
fn program_of(pid: u32) -> Option<String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::{
            Foundation::CloseHandle,
            System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION},
        };
        let mut path = [0u16; 1024];
        let mut length = path.len() as u32;
        // SAFETY: plain Win32 calls on a handle opened and closed here; `length` is the buffer's size.
        let read = unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return None;
            }
            let read = QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut length);
            CloseHandle(process);
            read
        };
        let path = PathBuf::from(String::from_utf16_lossy(&path[..length as usize]));
        (read != 0).then(|| path.file_stem().map(|s| s.to_string_lossy().to_lowercase()))?
    }
    #[cfg(not(windows))]
    {
        let _ = pid;
        None
    }
}

/// Whether `/models` answered like an AI server: ChatGPT's list, which can be empty.
fn is_model_list(answer: &Value) -> bool {
    match answer["data"].as_array() {
        Some(models) if !models.is_empty() => models.iter().all(|m| m["id"].is_string()),
        _ => answer["object"] == "list",
    }
}

/// Every local AI server running on this PC, whichever app it's from and whatever its port: each program waiting for
/// connections is asked for its models.
async fn servers() -> Vec<Found> {
    let Ok(client) = local_client(Duration::from_millis(1500)) else { return Vec::new() };
    let ports = tauri::async_runtime::spawn_blocking(|| {
        let ports = listening(&windows_tool("netstat.exe", &["-ano"]).unwrap_or_default());
        ports.into_iter().filter(|p| p.2 != std::process::id()).filter_map(|(host, port, pid)| Some((host, port, program_of(pid)?))).collect::<Vec<_>>()
    });
    let asked: Vec<_> = ports
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|(host, port, program)| {
            let client = client.clone();
            tauri::async_runtime::spawn(async move {
                let address = format!("http://{host}:{port}/v1");
                let answer: Value = client.get(format!("{address}/models")).send().await.ok()?.json().await.ok()?;
                let known = NAMES.iter().find(|(file, _)| program.starts_with(file)).map(|(_, name)| name.to_string());
                let name = known.unwrap_or_else(|| format!("Local AI (port {port})"));
                is_model_list(&answer).then(|| Found { id: address.clone(), name, kind: "server", ready: true, detail: address, start: false })
            })
        })
        .collect();
    let mut found: Vec<Found> = Vec::new();
    for answer in asked {
        if let Ok(Some(server)) = answer.await {
            found.push(server);
        }
    }
    found
}

/// Turns on the server of a local AI app the scan found switched off (`address`: its usual one), and waits for it.
#[tauri::command]
pub async fn start_local_ai(address: String) -> Result<(), String> {
    let app = APPS.iter().find(|app| app.address == address).ok_or("Craftora can't start that app.")?;
    let file = app.starter().ok_or_else(|| format!("{} isn't installed on this PC any more.", app.name))?;
    let mut command = Command::new(file);
    command.args(app.starter.2).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    if let Some(reach) = lm_studio_reach().filter(|_| app.name == "LM Studio") {
        command.args(["--bind", &reach]);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    // Not tied to Craftora: it's the user's own app, and stays on.
    command.spawn().map_err(|e| format!("Couldn't start {}: {e}", app.name))?;
    let begun = Instant::now();
    // LM Studio opens itself first: most of a minute on a busy PC.
    while begun.elapsed() < Duration::from_secs(120) {
        if servers().await.iter().any(|server| server.name == app.name) {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(700)).await;
    }
    Err(format!("{} didn't answer. Open it, turn on its local server, then scan again.", app.name))
}

/// The agent programs installed on this PC and the local AI servers answering right now.
#[tauri::command]
pub async fn agents_scan() -> Vec<Found> {
    let mut found: Vec<Found> = Program::ALL
        .iter()
        .map(|p| {
            let path = p.find();
            Found {
                id: p.id().into(),
                name: p.name().into(),
                kind: "program",
                ready: path.is_some(),
                detail: path.map_or("Not installed".into(), |f| f.display().to_string()),
                start: false,
            }
        })
        .collect();
    let running = servers().await;
    for app in APPS.iter().filter(|app| !running.iter().any(|server| server.name == app.name)) {
        let start = app.starter().is_some();
        let detail = if start { "Installed, but its server is off" } else { "Not installed" };
        found.push(Found { id: app.address.into(), name: app.name.into(), kind: "server", ready: false, detail: detail.into(), start });
    }
    found.extend(running);
    found
}

/// `address` tidied (no trailing slash; "/v1" added when it has no path, as Ollama and LM Studio
/// expect), if it's on this PC. Only this PC: the owner chose local AI only, and it means the UI
/// can't point Craftora's requests at another computer.
fn local_address(address: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(address.trim()).map_err(|_| "That isn't a web address. It looks like http://localhost:11434/v1".to_string())?;
    let host = url.host_str().unwrap_or("").trim_start_matches('[').trim_end_matches(']');
    let on_this_pc = host.eq_ignore_ascii_case("localhost") || host.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback());
    if !matches!(url.scheme(), "http" | "https") || !on_this_pc {
        return Err("Only an address on this PC works here, such as http://localhost:11434/v1".into());
    }
    let tidy = url.as_str().trim_end_matches('/').to_string();
    Ok(if url.path() == "/" { format!("{tidy}/v1") } else { tidy })
}

/// Local servers are reached directly, never through the proxy.
fn local_client(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder().no_proxy().timeout(timeout).build().map_err(|e| e.to_string())
}

async fn local_call(request: reqwest::RequestBuilder, address: &str) -> Result<Value, String> {
    let response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            "The local AI took too long to answer.".to_string()
        } else if e.is_connect() {
            format!("Nothing answered at {address}. Start your local AI app, then try again.")
        } else {
            format!("Couldn't reach the local AI: {e}")
        }
    })?;
    let status = response.status();
    let answer: Value = response.json().await.map_err(|_| format!("{address} didn't answer like an AI server."))?;
    if !status.is_success() {
        let detail = answer["error"]["message"].as_str().or(answer["error"].as_str()).unwrap_or("no details");
        let hint = if detail.contains("context") { " Give this model more room in your AI app: a context length of 8192 or more." } else { "" };
        return Err(format!("The local AI said: {detail}.{hint}"));
    }
    Ok(answer)
}

/// The models LM Studio has in memory now (only it has this list): first in the Assistant's, so that one answers instead
/// of a second one loaded beside it.
async fn loaded_models(address: &str) -> Vec<String> {
    let list = async {
        let list = format!("{}/api/v0/models", address.strip_suffix("/v1")?);
        local_client(Duration::from_secs(2)).ok()?.get(list).send().await.ok()?.json::<Value>().await.ok()
    };
    let list = list.await.unwrap_or_default();
    let models = list["data"].as_array().into_iter().flatten().filter(|m| m["state"] == "loaded");
    models.filter_map(|m| m["id"].as_str().map(str::to_string)).collect()
}

/// The models a local AI server has.
#[tauri::command]
pub async fn local_models(address: String) -> Result<Vec<ModelInfo>, String> {
    let address = local_address(&address)?;
    let answer = local_call(local_client(Duration::from_secs(5))?.get(format!("{address}/models")), &address).await?;
    let loaded = loaded_models(&address).await;
    let mut models: Vec<ModelInfo> = answer["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| m["id"].as_str())
        // These turn text into numbers for searching; they can't talk.
        .filter(|id| !id.to_lowercase().contains("embed"))
        .map(|id| ModelInfo { id: id.into(), label: id.into() })
        .collect();
    models.sort_by_key(|m| !loaded.contains(&m.id));
    if models.is_empty() {
        return Err(format!("{address} has no models yet. Download one in your local AI app first."));
    }
    Ok(models)
}

/// One request (ChatGPT's shape) to a local AI server.
#[tauri::command]
pub async fn local_generate(address: String, body: Value) -> Result<Value, String> {
    let address = local_address(&address)?;
    local_call(local_client(STEP_LIMIT)?.post(format!("{address}/chat/completions")).json(&body), &address).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_addresses_on_this_pc() {
        assert_eq!(local_address("http://localhost:11434").unwrap(), "http://localhost:11434/v1");
        assert_eq!(local_address(" http://127.0.0.1:1234/v1/ ").unwrap(), "http://127.0.0.1:1234/v1");
        assert_eq!(local_address("http://[::1]:8642/api").unwrap(), "http://[::1]:8642/api");
        assert!(local_address("http://192.168.1.5:11434/v1").is_err());
        assert!(local_address("http://localhost.evil.com/v1").is_err());
        assert!(local_address("file:///C:/x").is_err());
        assert!(local_address("localhost:11434").is_err());
    }

    #[test]
    fn finds_every_port_that_waits_for_this_pc() {
        // As a German Windows prints it, with a port open to the network, one on IPv6 only, and a connection in use.
        let netstat = "
Aktive Verbindungen

  Proto  Lokale Adresse         Remoteadresse          Status           PID
  TCP    127.0.0.1:1234         0.0.0.0:0              ABHOEREN         4321
  TCP    0.0.0.0:8080           0.0.0.0:0              ABHOEREN         77
  TCP    192.168.1.5:139        0.0.0.0:0              ABHOEREN         4
  TCP    127.0.0.1:1234         127.0.0.1:50000        HERGESTELLT      4321
  TCP    [::]:8080              [::]:0                 ABHOEREN         77
  TCP    [::1]:1337             [::]:0                 ABHOEREN         99
  UDP    0.0.0.0:5353           *:*                                     88
";
        assert_eq!(listening(netstat), [("127.0.0.1", 1234, 4321), ("127.0.0.1", 8080, 77), ("[::1]", 1337, 99)]);
    }

    #[test]
    fn knows_an_ai_servers_answer() {
        assert!(is_model_list(&json!({ "data": [{ "id": "a" }, { "id": "b" }] })));
        // Ollama without a model yet.
        assert!(is_model_list(&json!({ "object": "list", "data": null })));
        assert!(!is_model_list(&json!({ "data": [{ "name": "a row of something else" }] })));
        assert!(!is_model_list(&json!({ "error": "Unexpected endpoint" })));
    }

    /// An app nobody has heard of, on a port of its own: found, and its models without the ones that can't talk.
    #[test]
    fn finds_an_unknown_apps_server() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut stream = stream;
                let _ = stream.read(&mut [0; 2048]);
                let body = r#"{"object":"list","data":[{"id":"text-embedding-tiny"},{"id":"talker-4b"}]}"#;
                let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            }
        });
        let netstat = windows_tool("netstat.exe", &["-ano"]).unwrap();
        assert!(listening(&netstat).iter().any(|p| p.1 == port && p.2 == std::process::id()));
        assert!(program_of(std::process::id()).is_some_and(|name| name.starts_with("craftora")));
        let models = tauri::async_runtime::block_on(local_models(format!("http://127.0.0.1:{port}"))).unwrap();
        assert_eq!(models.into_iter().map(|m| m.id).collect::<Vec<_>>(), ["talker-4b"]);
    }

    #[test]
    fn reads_each_programs_answer() {
        let claude = "warning line\n{\"type\":\"result\",\"is_error\":false,\"result\":\"{\\\"say\\\":\\\"hi\\\"}\"}";
        assert_eq!(Program::Claude.reply(claude), Some(Ok("{\"say\":\"hi\"}".into())));
        let claude_failed = "{\"is_error\":true,\"result\":\"Not logged in\"}";
        assert_eq!(Program::Claude.reply(claude_failed), Some(Err("Not logged in".into())));
        let gemini = "{\n  \"response\": \"ok\",\n  \"stats\": {}\n}";
        assert_eq!(Program::GeminiCli.reply(gemini), Some(Ok("ok".into())));
        assert_eq!(Program::GeminiCli.reply("{\"error\":{\"message\":\"quota\"}}"), Some(Err("quota".into())));
        let agy = "{\"event\":\"init\"}\n{\"event\":\"result\",\"result\":{\"status\":\"SUCCESS\",\"response\":\"ok\\n\"}}";
        assert_eq!(Program::Antigravity.reply(agy), Some(Ok("ok\n".into())));
        let agy_failed = "{\"event\":\"result\",\"result\":{\"status\":\"ERROR\",\"error\":\"empty prompt\"}}";
        assert_eq!(Program::Antigravity.reply(agy_failed), Some(Err("empty prompt".into())));
        assert_eq!(Program::Codex.reply("  done \n"), Some(Ok("done".into())));
        assert_eq!(Program::Claude.reply("Error: not json"), None);
    }

    #[test]
    fn reads_each_programs_model_list() {
        let gemini = "Available Gemini Models:\n\nauto (Auto)\n  Description:   Let it decide (a, b)\n\ngemini-9-pro (gemini-9-pro)\n  Context limit: 1 (x)\n\ngemini-9-flash (gemini-9-flash)\n";
        let models: Vec<_> = listed_models(gemini).into_iter().map(|m| (m.id, m.label)).collect();
        assert_eq!(models, [("gemini-9-pro".to_string(), "gemini-9-pro".to_string()), ("gemini-9-flash".into(), "gemini-9-flash, quicker".into())]);
        let agy = "Fetching available models...\nmodel-a-high\tModel A (High)\nmodel-b-flash-low\tModel B Flash (Low)\nbad id\tNope\n";
        let labels: Vec<_> = listed_models(agy).into_iter().map(|m| m.label).collect();
        assert_eq!(labels, ["Model A (High)", "Model B Flash (Low), quicker"]);
        assert!(run(Program::Claude, "hi", Some("x; rm")).is_err());
    }
}
