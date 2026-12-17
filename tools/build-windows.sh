#!/usr/bin/env bash
# FiliQuiz — build Windows x64 da Linux (o macOS).
#
# Uso:
#   tools/build-windows.sh [percorso/app.html] [versione]
# Esempi:
#   tools/build-windows.sh                      # usa windows/placeholder.html, v1.0.0
#   tools/build-windows.sh ../app.html 3.5.0    # guscio flat (bar/error + assets/avatars accanto)
#
# Risultato in windows/dist/:
#   FiliQuiz-win-Setup.exe      installer (Velopack, collegamento Desktop+Start)
#   FiliQuiz-win-Portable.zip   versione portable (estrai e avvia FiliQuiz.exe)
# Se Velopack non e' utilizzabile, viene prodotto almeno
#   FiliQuiz-portable.zip       zip della cartella pubblicata
#
# Note sull'ambiente (verificate il 16/12/2026 in questa VM Linux):
# - Lo script ufficiale dotnet-install.sh qui FALLISCE: estrae in streaming
#   (curl | tar) e tar muore con "No space left on device" dopo ~300 MB,
#   anche con disco libero. Scaricando il tarball su file ed estraendolo
#   con tar -xzf funziona. Per questo qui NON si usa dotnet-install.sh.
# - SDK, cache NuGet, publish e temp stanno in tools/.cache (~1,8 GB con
#   anche Velopack CLI; cancellabile in qualsiasi momento, lo script la
#   ricrea scaricando di nuovo). NON usare /var/tmp in questa VM: e' un
#   tmpfs da 2 GB e Velopack ci muore con ENOSPC durante il packaging.
#   Sovrascrivibile con FILIQUIZ_BUILD_CACHE=/percorso. Se esiste gia' un
#   SDK funzionante in tools/dotnet (o in $DOTNET_DIR), viene usato quello.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_HTML="${1:-$ROOT/windows/placeholder.html}"
VERSION="${2:-$(tr -d ' \t\r\n' < "$ROOT/release-version.txt")}"
SDK_VERSION="8.0.428"
VPK_VERSION="1.2.161"

case "$APP_HTML" in
  /*) ;;
  *) APP_HTML="$(pwd)/$APP_HTML" ;;
esac
if [ ! -f "$APP_HTML" ]; then
  echo "ERRORE: app.html non trovato: $APP_HTML" >&2
  exit 1
fi

CACHE="${FILIQUIZ_BUILD_CACHE:-$SCRIPT_DIR/.cache}"
if ! mkdir -p "$CACHE" 2>/dev/null || [ ! -w "$CACHE" ]; then
  CACHE="/var/tmp/filiquiz-build"
  mkdir -p "$CACHE"
fi
export TMPDIR="$CACHE/tmp"
export DOTNET_CLI_HOME="$CACHE/home"
export NUGET_PACKAGES="$CACHE/nuget"
export DOTNET_CLI_TELEMETRY_OPTOUT=1
export DOTNET_NOLOGO=1
mkdir -p "$TMPDIR" "$DOTNET_CLI_HOME" "$NUGET_PACKAGES"

# --- SDK .NET portatile ---------------------------------------------------
DOTNET=""
for candidate in "${DOTNET_DIR:-}" "$SCRIPT_DIR/dotnet" "$CACHE/dotnet"; do
  if [ -n "$candidate" ] && [ -x "$candidate/dotnet" ] && "$candidate/dotnet" --list-sdks >/dev/null 2>&1; then
    DOTNET="$candidate/dotnet"
    break
  fi
done
if [ -z "$DOTNET" ]; then
  TARBALL="$CACHE/dotnet-sdk-$SDK_VERSION-linux-x64.tar.gz"
  URL="https://builds.dotnet.microsoft.com/dotnet/Sdk/$SDK_VERSION/dotnet-sdk-$SDK_VERSION-linux-x64.tar.gz"
  if [ ! -s "$TARBALL" ]; then
    echo ">> Scarico .NET SDK $SDK_VERSION (portatile, ~217 MB)…"
    curl -sSL -o "$TARBALL.part" "$URL"
    mv "$TARBALL.part" "$TARBALL"
  fi
  echo ">> Estraggo SDK in $CACHE/dotnet…"
  rm -rf "$CACHE/dotnet"
  mkdir -p "$CACHE/dotnet"
  tar -xzf "$TARBALL" -C "$CACHE/dotnet"
  rm -f "$TARBALL"  # libera ~217 MB: l'SDK estratto basta
  # Potatura parti SDK non usate (ASP.NET, template): ~50 MB risparmiati
  # nella cache di build.
  rm -rf "$CACHE/dotnet/shared/Microsoft.AspNetCore.App" \
         "$CACHE/dotnet/packs/Microsoft.AspNetCore.App.Ref" \
         "$CACHE/dotnet/templates"
  DOTNET="$CACHE/dotnet/dotnet"
fi
export DOTNET_ROOT="$(dirname "$DOTNET")"
echo ">> SDK: $("$DOTNET" --version) ($DOTNET)"
echo ">> app.html: $APP_HTML ($(stat -c%s "$APP_HTML") byte), versione $VERSION"

# --- Publish self-contained win-x64 ---------------------------------------
# Self-contained: sul PC di Filippo NON serve installare .NET.
# Serve solo il runtime WebView2 (di serie su Windows 11 e quasi tutti
# i Windows 10 aggiornati). Niente PublishSingleFile: con WebView2 la
# cartella con le DLL native accanto all'exe e' la strada affidabile;
# ci pensa l'installer a presentarla come un'unica app.
PUBLISH_DIR="$CACHE/publish"
rm -rf "$PUBLISH_DIR"
"$DOTNET" publish "$ROOT/windows/FiliQuiz.csproj" \
  -c Release -r win-x64 --self-contained true \
  -p:PublishSingleFile=false \
  -p:Version="$VERSION" \
  -p:AppHtmlPath="$APP_HTML" \
  -o "$PUBLISH_DIR"

# Intermedi di compilazione nella cartella sorgenti: via.
rm -rf "$ROOT/windows/bin" "$ROOT/windows/obj"

# La http-cache NuGet duplica i pacchetti (~100 MB): via, serve spazio
# per il packaging Velopack.
rm -rf "$DOTNET_CLI_HOME/.local/share/NuGet/http-cache"

# Documentazione XML delle DLL: non serve a runtime.
rm -f "$PUBLISH_DIR"/*.xml

# Guscio v3 nella cartella app/ accanto all'eseguibile: home, barra
# superiore, pagina d'errore e SOLO gli avatar ufficiali dei giochi.
# I giochi sono i veri siti sorgente, aperti dentro WebView2: niente
# moduli ricreati e niente foto di gioco nel pacchetto.
mkdir -p "$PUBLISH_DIR/app/assets"
cp "$APP_HTML" "$PUBLISH_DIR/app/app.html"
cp "$ROOT/bar.html" "$ROOT/error.html" "$PUBLISH_DIR/app/"
if [ -d "$ROOT/assets/avatars" ]; then
  cp -r "$ROOT/assets/avatars" "$PUBLISH_DIR/app/assets/avatars"
  echo ">> avatar: $(find "$PUBLISH_DIR/app/assets/avatars" -type f | wc -l) file, $(du -sh "$PUBLISH_DIR/app/assets/avatars" | cut -f1)"
else
  echo "ATTENZIONE: assets/avatars assente, gli avatar mancheranno." >&2
fi

if [ ! -f "$PUBLISH_DIR/FiliQuiz.exe" ]; then
  echo "ERRORE: FiliQuiz.exe non prodotto." >&2
  exit 1
fi
echo ">> Publish OK:"
command -v file >/dev/null && file "$PUBLISH_DIR/FiliQuiz.exe" || true
du -sh "$PUBLISH_DIR"
ls "$PUBLISH_DIR" | sed -n '1,30p'

# --- Installer Velopack (+ portable) --------------------------------------
DIST="$ROOT/windows/dist"
mkdir -p "$DIST"
# Pulisci gli artefatti di build precedenti (solo i nomi generati da qui).
# Il pacchetto full della versione precedente resta in dist: vpk lo usa
# per creare il pacchetto delta dell'aggiornamento in app. Via solo il full della stessa
# versione che stiamo per ricostruire.
rm -f "$DIST"/FiliQuiz-win-Setup.exe "$DIST"/FiliQuiz-win-Portable.zip \
      "$DIST"/FiliQuiz-portable.zip "$DIST"/FiliQuiz-"$VERSION"-full.nupkg \
      "$DIST"/FiliQuiz-"$VERSION"-delta.nupkg \
      "$DIST"/releases.win.json "$DIST"/RELEASES "$DIST"/assets.win.json
VPK="$CACHE/tools/vpk"
if [ ! -x "$VPK" ]; then
  echo ">> Installo Velopack CLI (vpk $VPK_VERSION)…"
  "$DOTNET" tool install --tool-path "$CACHE/tools" vpk --version "$VPK_VERSION" || true
fi

PACKED=0
if [ -x "$VPK" ]; then
  echo ">> Creo installer con Velopack…"
  if "$VPK" '[win]' pack \
      --runtime win-x64 \
      --packId FiliQuiz \
      --packVersion "$VERSION" \
      --packDir "$PUBLISH_DIR" \
      --mainExe FiliQuiz.exe \
      --packTitle FiliQuiz \
      --packAuthors "Filippo Girolami" \
      --icon "$ROOT/windows/icon.ico" \
      --shortcuts Desktop,StartMenuRoot \
      --outputDir "$DIST"; then
    PACKED=1
  else
    echo "ATTENZIONE: vpk pack fallito, ripiego sullo zip portable." >&2
  fi
fi

if [ "$PACKED" -eq 0 ]; then
  echo ">> Creo zip portable di ripiego…"
  python3 - "$PUBLISH_DIR" "$DIST/FiliQuiz-portable.zip" <<'PY'
import os, sys, zipfile
src, dest = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for base, _dirs, files in os.walk(src):
        for name in files:
            full = os.path.join(base, name)
            z.write(full, os.path.join("FiliQuiz", os.path.relpath(full, src)))
print("scritto", dest)
PY
fi

echo ">> Artefatti in $DIST:"
ls -lh "$DIST"
sha256sum "$DIST"/* 2>/dev/null || true
