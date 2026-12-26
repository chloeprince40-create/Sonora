#!/usr/bin/env bash
set -e
export JAVA_HOME="$HOME/tools/jdk-17.0.21.1+2"
export ANDROID_HOME="$HOME/tools/android-sdk"
BT="$ANDROID_HOME/build-tools/34.0.0"
export PATH="$JAVA_HOME/bin:$BT:$PATH"

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

rm -rf build && mkdir -p build/gen build/classes build/out

# 1. Compile resources
aapt2 compile --dir app/src/main/res -o build/res.zip

# 2. Link resources + manifest -> base.apk + R.java
aapt2 link -o build/base.apk \
  -I "$ANDROID_HOME/platforms/android-34/android.jar" \
  --manifest AndroidManifest.xml \
  --java build/gen \
  --min-sdk-version 21 \
  --target-sdk-version 34 \
  --version-code 1 \
  --version-name "1.0" \
  build/res.zip

# 3. Compile Java
javac -source 8 -target 8 \
  -cp "$ANDROID_HOME/platforms/android-34/android.jar" \
  -d build/classes \
  build/gen/com/sonora/app/R.java \
  app/src/main/java/com/sonora/app/MainActivity.java

# 4. Dex
d8 --lib "$ANDROID_HOME/platforms/android-34/android.jar" --output build/out build/classes/com/sonora/app/*.class

# 5. Add dex to apk
cd build/out && zip -j ../base.apk classes.dex && cd "$ROOT"

# 6. Align
zipalign -p 4 build/base.apk build/sonora-aligned.apk

# 7. Sign (keystore created separately)
echo "Build done: build/sonora-aligned.apk"
