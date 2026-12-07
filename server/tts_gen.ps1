param(
    [Parameter(Mandatory=$true)][string]$SsmlPath,
    [Parameter(Mandatory=$true)][string]$OutPath,
    [string]$Voice = "",
    [int]$Rate = 0
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
if ($Voice -ne "") {
    try { $synth.SelectVoice($Voice) } catch { }
}
$ssml = [IO.File]::ReadAllText($SsmlPath)
$synth.SetOutputToWaveFile($OutPath)
try {
    $synth.SpeakSsml($ssml)
} catch {
    # Some SAPI voices reject prosody attributes; fall back to plain speech.
    $synth.SpeakSsml("<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>" + [Security.SecurityElement]::Escape($ssml) + "</speak>")
}
$synth.Dispose()
if (-not (Test-Path $OutPath)) { throw "Speech synthesis produced no file" }
