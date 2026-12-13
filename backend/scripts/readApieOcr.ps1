param([Parameter(Mandatory)][string]$InputPath, [ValidateSet('png','jpeg','sample-pdf')][string]$Kind)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime] | Out-Null
$script:asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

function Wait-Result($Operation, [type]$ResultType) {
  $task = $script:asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
  $task.GetAwaiter().GetResult()
}
$file = Wait-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync([IO.Path]::GetFullPath($InputPath))) ([Windows.Storage.StorageFile])
$stream = $null
$page = $null
$bitmap = $null
try {
  if ($Kind -eq 'sample-pdf') {
    [Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime] | Out-Null
    [Windows.Data.Pdf.PdfPageRenderOptions,Windows.Data.Pdf,ContentType=WindowsRuntime] | Out-Null
    $pdf = Wait-Result ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
    if ($pdf.PageCount -ne 1) { throw 'Expected a one-page fixture' }
    $page = $pdf.GetPage(0)
    $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
    $settings = [Windows.Data.Pdf.PdfPageRenderOptions]::new()
    $settings.DestinationWidth = 1224
    $action = $page.RenderToStreamAsync($stream, $settings)
    $asAction = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
    } | Select-Object -First 1
    [void]$asAction.Invoke($null,@($action)).GetAwaiter().GetResult()
    $stream.Seek(0)
  } else {
    $stream = Wait-Result ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  }
  $decoder = Wait-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  if ($decoder.PixelWidth -lt 160 -or $decoder.PixelHeight -lt 100 -or
      $decoder.PixelWidth * $decoder.PixelHeight -gt 6000000 -or $decoder.PixelWidth -gt 3000 -or $decoder.PixelHeight -gt 3000) {
    throw 'Image dimensions are outside the supported OCR range'
  }
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
  if (!$engine) { throw 'English OCR language resources unavailable' }
  $task = $decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,[Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore)
  $bitmap = Wait-Result $task ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Wait-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  [Console]::WriteLine((@($result.Lines | ForEach-Object Text) -join [Environment]::NewLine))
} finally {
  if ($bitmap) { $bitmap.Dispose() }
  if ($page) { $page.Dispose() }
  if ($stream) { $stream.Dispose() }
}
