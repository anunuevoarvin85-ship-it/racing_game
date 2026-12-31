# Serve files from this folder and fail loudly if the local server cannot start.
$ErrorActionPreference = "Stop"
$root = [System.IO.Path]::GetFullPath($PSScriptRoot)
$rootPrefix = $root.TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar

# Use localhost so browsers treat this HTTP origin as secure for PWA features.
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:8000/")
$listener.Start()

Write-Host "Coastline Run is available at http://localhost:8000/"
Write-Host "Press Ctrl+C to stop the local server."

try {
  while ($listener.IsListening) {
    $context = $listener.GetContext()
    $response = $context.Response
    try {
      # Only serve ordinary page and asset requests.
      if ($context.Request.HttpMethod -ne "GET" -and $context.Request.HttpMethod -ne "HEAD") {
        $response.StatusCode = 405
        $response.Close()
        continue
      }

      $relativePath = [Uri]::UnescapeDataString($context.Request.Url.AbsolutePath.TrimStart("/"))
      if ([string]::IsNullOrWhiteSpace($relativePath)) {
        $relativePath = "index.html"
      }

      # Normalize requested paths and reject traversal outside the game folder.
      $filePath = [System.IO.Path]::GetFullPath((Join-Path $root $relativePath))
      if (-not $filePath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        $response.StatusCode = 400
        $response.Close()
        continue
      }
      if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) {
        $response.StatusCode = 404
        $response.Close()
        continue
      }

      # Set browser-compatible MIME types for app modules, styles, icons, and manifest.
      $response.ContentType = switch ([System.IO.Path]::GetExtension($filePath).ToLowerInvariant()) {
        ".html" { "text/html; charset=utf-8" }
        ".js" { "text/javascript; charset=utf-8" }
        ".css" { "text/css; charset=utf-8" }
        ".webmanifest" { "application/manifest+json" }
        ".svg" { "image/svg+xml" }
        ".png" { "image/png" }
        ".txt" { "text/plain; charset=utf-8" }
        default { "application/octet-stream" }
      }
      $response.Headers["Cache-Control"] = "no-cache"
      $response.Headers["X-Content-Type-Options"] = "nosniff"
      if ($context.Request.HttpMethod -eq "GET") {
        $bytes = [System.IO.File]::ReadAllBytes($filePath)
        $response.ContentLength64 = $bytes.Length
        $response.OutputStream.Write($bytes, 0, $bytes.Length)
      }
      $response.Close()
    } catch {
      # Report individual request failures and return an explicit server error.
      Write-Warning "Unable to serve request: $($_.Exception.Message)"
      $response.StatusCode = 500
      $response.Close()
    }
  }
} finally {
  # Release the localhost port when the user stops the server with Ctrl+C.
  $listener.Stop()
  $listener.Close()
}
