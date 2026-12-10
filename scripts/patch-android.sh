#!/usr/bin/env bash
# Tweaks to the generated Android project: landscape only, keep the screen on.
set -euo pipefail
MANIFEST="android/app/src/main/AndroidManifest.xml"
if ! grep -q 'screenOrientation' "$MANIFEST"; then
  # first <activity is MainActivity
  sed -i '0,/<activity/s//<activity android:screenOrientation="sensorLandscape"/' "$MANIFEST"
fi
ACT=$(find android/app/src/main/java -name MainActivity.java | head -1)
if [[ -n "$ACT" ]] && ! grep -q FLAG_KEEP_SCREEN_ON "$ACT"; then
  PKG_LINE=$(grep '^package' "$ACT")
  cat > "$ACT" <<JAVA
$PKG_LINE

import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // don't let the screen dim in the middle of a reverse
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
}
JAVA
fi
echo "Android project patched (landscape, screen stays on)"
