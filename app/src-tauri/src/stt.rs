pub(crate) const FAILED: &str = "本机识别启动失败，请检查 Windows 桌面语音组件后重试";

#[cfg(not(windows))]
pub(crate) fn transcribe(_: &str) -> Result<String, &'static str> {
    Err("本机识别仅支持 Windows，请改用键盘输入")
}

#[cfg(windows)]
pub(crate) use windows::transcribe;

#[cfg(windows)]
mod windows {
    use super::FAILED;
    use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
    use std::{
        io::{Read, Write},
        os::windows::process::CommandExt,
        path::PathBuf,
        process::{Command, Stdio},
        thread,
        time::{Duration, Instant},
    };

    const INVALID: &str = "本机识别无法读取录音，请重新录制 WAV";
    const SILENT: &str = "本机识别未听清，请靠近麦克风重说";
    const TIMEOUT: &str = "本机识别超时，请缩短录音重试";
    const MAX_BASE64: usize = 16 * 1024 * 1024;

    fn powershell(script: &str) -> Result<Command, &'static str> {
        let root = std::env::var_os("SystemRoot").ok_or(FAILED)?;
        let mut cmd = Command::new(
            PathBuf::from(root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe"),
        );
        let utf16: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
        cmd.creation_flags(0x08000000) // CREATE_NO_WINDOW
            .args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-EncodedCommand",
            ])
            .arg(B64.encode(utf16));
        Ok(cmd)
    }

    pub(crate) fn transcribe(input: &str) -> Result<String, &'static str> {
        let input = input.trim();
        let b64 = input.split_once("base64,").map_or(input, |(_, data)| data);
        if b64.len() > MAX_BASE64 {
            return Err("本机识别录音过长，请分段录制");
        }
        let wav = B64.decode(b64).map_err(|_| INVALID)?;
        if !wav.starts_with(b"RIFF") || wav.get(8..12) != Some(b"WAVE") {
            return Err(INVALID);
        }
        let mut child = powershell(include_str!("dictation.ps1"))?
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| FAILED)?;
        let mut stdin = child.stdin.take().unwrap();
        let mut stdout = child.stdout.take().unwrap();
        // Drain both pipes concurrently: the deadline also covers a blocked stdin write.
        thread::scope(|s| {
            let writer = s.spawn(move || stdin.write_all(&wav));
            let reader = s.spawn(move || {
                let mut text = String::new();
                stdout.read_to_string(&mut text).map(|_| text)
            });
            let deadline = Instant::now() + Duration::from_secs(90);
            let status = loop {
                match child.try_wait() {
                    Ok(Some(status)) => break status,
                    Ok(None) if Instant::now() < deadline => {
                        thread::sleep(Duration::from_millis(40))
                    }
                    other => {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(if other.is_err() { FAILED } else { TIMEOUT });
                    }
                }
            };
            match status.code() {
                Some(0) => {
                    writer.join().map_err(|_| FAILED)?.map_err(|_| FAILED)?;
                    let text = reader.join().map_err(|_| FAILED)?.map_err(|_| FAILED)?;
                    if text.trim().is_empty() {
                        Err(SILENT)
                    } else {
                        Ok(text)
                    }
                }
                Some(10) => Err("本机识别缺少中文听写，请在 Windows 语言选项中安装中文语音"),
                Some(11) => Err(INVALID),
                Some(12) => Err(SILENT),
                _ => Err(FAILED),
            }
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn invalid_audio() {
            assert_eq!(transcribe("data:audio/wav;base64,!"), Err(INVALID));
            assert_eq!(transcribe("YQ=="), Err(INVALID));
        }

        #[test]
        #[ignore = "requires installed Windows zh-CN desktop voice and recognizer"]
        fn windows_dictation_roundtrip() {
            let synth = r#"
                $ErrorActionPreference = 'Stop'
                Add-Type -AssemblyName System.Speech
                $s = [System.Speech.Synthesis.SpeechSynthesizer]::new()
                $s.SelectVoiceByHints('NotSet', 'NotSet', 0, [cultureinfo]'zh-CN')
                $wav = [IO.MemoryStream]::new()
                $s.SetOutputToWaveStream($wav)
                $prompt = [System.Speech.Synthesis.PromptBuilder]::new([cultureinfo]'zh-CN')
                $prompt.AppendText('今天天气很好。')
                $prompt.AppendBreak([TimeSpan]::FromSeconds(2))
                $prompt.AppendText('我们一起去公园散步。')
                $s.Speak($prompt)
                $s.SetOutputToNull()
                $bytes = $wav.ToArray()
                [Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length)
            "#;
            let out = powershell(synth).unwrap().output().unwrap();
            assert!(out.status.success());
            let text = transcribe(&B64.encode(out.stdout)).unwrap();
            println!("Windows dictation: {text}");
            assert!(text.split('。').filter(|p| !p.trim().is_empty()).count() >= 2);
        }
    }
}
