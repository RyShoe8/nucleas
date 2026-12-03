$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.Speech
    $installed = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq 'en' } | Select-Object -First 1
    if (-not $installed) { throw 'Install an English Windows speech recognition language in Windows Settings, then try again.' }
    $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($installed)
    $choices = [System.Speech.Recognition.Choices]::new()
    $choices.Add([string[]]@('Nucleas', 'Nucleus'))
    $builder = [System.Speech.Recognition.GrammarBuilder]::new($choices)
    $builder.Culture = $installed.Culture
    $engine.LoadGrammar([System.Speech.Recognition.Grammar]::new($builder))
    $engine.SetInputToDefaultAudioDevice()
    [Console]::Out.WriteLine('READY')
    while ($true) {
        $result = $engine.Recognize([TimeSpan]::FromSeconds(1))
        if ($result -and $result.Confidence -ge 0.65) { [Console]::Out.WriteLine('WAKE') }
    }
} catch {
    [Console]::Out.WriteLine('ERROR:' + $_.Exception.Message)
    exit 1
} finally { if ($engine) { $engine.Dispose() } }
