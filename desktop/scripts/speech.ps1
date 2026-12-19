$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot '../native/bin/speech'
New-Item -ItemType Directory -Force -Path $root | Out-Null
function Get-SpeechHash($file) {
  $stream = [IO.File]::OpenRead($file)
  $hash = [Security.Cryptography.SHA256]::Create()
  try { [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-','') }
  finally { $stream.Dispose(); $hash.Dispose() }
}
function Get-VerifiedSpeechFile($name,$url,$sha) {
  $file = Join-Path $root $name
  if (!(Test-Path $file) -or (Get-SpeechHash $file) -ne $sha) {
    curl.exe -fsSL --retry 3 --max-time 240 --output "$file.part" $url
    if ($LASTEXITCODE -ne 0 -or (Get-SpeechHash "$file.part") -ne $sha) { throw "Failed verification of $name" }
    Move-Item -LiteralPath "$file.part" -Destination $file -Force
  }
}
Get-VerifiedSpeechFile 'runtime.zip' 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip' 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b'
[void][Reflection.Assembly]::LoadWithPartialName("System.IO.Compression.FileSystem")
$unpacked = Join-Path $root ([Guid]::NewGuid().ToString())
[IO.Compression.ZipFile]::ExtractToDirectory("$root/runtime.zip",$unpacked)
$cli=Get-ChildItem $unpacked -Filter 'whisper-cli.exe' -Recurse | Select-Object -First 1
if (!$cli) { throw 'Missing speech runtime' }
Copy-Item $cli.FullName $root -Force
Copy-Item "$($cli.DirectoryName)/*.dll" $root -Force
Remove-Item -LiteralPath $unpacked -Recurse -Force
Get-VerifiedSpeechFile 'base.bin' 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en-q5_1.bin' '4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f'
Get-VerifiedSpeechFile 'tiny.bin' 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en-q5_1.bin' 'c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b'
