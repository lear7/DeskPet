# Embedded in the Windows child process. stdin = WAV bytes, stdout = UTF-8 text.
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.Speech
    $installed = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
    # Use Microsoft's desktop engines only; prefer Mandarin (PRC).
    $chinese = $installed | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq 'zh' -and $_.Id -like 'MS-*-DESK' } |
        Sort-Object { $_.Culture.Name -ne 'zh-CN' }
    foreach ($info in $chinese) {
        try {
            $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($info)
            $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
            break
        } catch {
            if ($engine) { $engine.Dispose(); $engine = $null }
        }
    }
    if (-not $engine) { exit 10 }

    $wav = [IO.MemoryStream]::new()
    [Console]::OpenStandardInput().CopyTo($wav)
    $wav.Position = 0
    try { $engine.SetInputToWaveStream($wav) } catch { exit 11 }

    # Queue events on the PowerShell runspace, collecting every phrase up to EOF.
    Register-ObjectEvent $engine SpeechRecognized -SourceIdentifier phrase | Out-Null
    Register-ObjectEvent $engine RecognizeCompleted -SourceIdentifier done | Out-Null
    $phrases = [Collections.Generic.List[string]]::new()
    $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
    while ($true) {
        $eventRecord = Wait-Event
        Remove-Event -EventIdentifier $eventRecord.EventIdentifier
        if ($eventRecord.SourceIdentifier -eq 'done') {
            if ($eventRecord.SourceEventArgs.Error -or $eventRecord.SourceEventArgs.Cancelled) { exit 13 }
            break
        }
        $text = $eventRecord.SourceEventArgs.Result.Text.Trim()
        if ($text) { $phrases.Add($text) }
    }
    if (-not $phrases.Count) { exit 12 }
    $bytes = [Text.Encoding]::UTF8.GetBytes(($phrases -join [char]0x3002))
    [Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length)
} catch { exit 13 } finally {
    if ($engine) { $engine.Dispose() }
    if ($wav) { $wav.Dispose() }
}
exit 0
