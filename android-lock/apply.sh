#!/usr/bin/env bash
# 由 Build APK 工作流在 shell 目录里调用：把锁机功能装进刚生成的安卓工程
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"
MAIN=android/app/src/main
JAVA="$MAIN/java/com/weiguzhi/floatapp"
mkdir -p "$JAVA" "$MAIN/res/xml" "$MAIN/res/values"
cp "$SRC"/*.java "$JAVA/"
cp "$SRC/app_lock_service.xml" "$MAIN/res/xml/"
cp "$SRC/app_lock_strings.xml" "$MAIN/res/values/"
cp "$SRC/agent_service.xml" "$MAIN/res/xml/"
cp "$SRC/agent_strings.xml" "$MAIN/res/values/"

python3 - "$MAIN/AndroidManifest.xml" <<'PY'
import sys
path = sys.argv[1]
xml = open(path, encoding="utf-8").read()
service = '''<service android:name=".AppLockService" android:exported="true"
            android:label="Float 应用锁机"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
            <intent-filter><action android:name="android.accessibilityservice.AccessibilityService"/></intent-filter>
            <meta-data android:name="android.accessibilityservice" android:resource="@xml/app_lock_service"/>
        </service>
    '''
agent = '''<service android:name=".AgentService" android:exported="true"
            android:label="Float 代操作"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
            <intent-filter><action android:name="android.accessibilityservice.AccessibilityService"/></intent-filter>
            <meta-data android:name="android.accessibilityservice" android:resource="@xml/agent_service"/>
        </service>
    '''
notice = '''<service android:name=".NoticeService" android:exported="true"
            android:label="Float 读通知"
            android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE">
            <intent-filter><action android:name="android.service.notification.NotificationListenerService"/></intent-filter>
        </service>
    '''
queries = '''<queries>
        <intent><action android:name="android.view.InputMethod"/></intent>
        <intent><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent>
        <intent><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.HOME"/></intent>
        <intent><action android:name="android.intent.action.DIAL"/><data android:scheme="tel"/></intent>
    </queries>
'''
assert "</application>" in xml and "</manifest>" in xml, "AndroidManifest.xml 结构不对"
# 键盘弹出时缩小页面，而不是把整个窗口往上推
if "windowSoftInputMode" not in xml:
    xml = xml.replace('android:name=".MainActivity"', 'android:name=".MainActivity" android:windowSoftInputMode="adjustResize"', 1)
if "AppLockService" not in xml:
    xml = xml.replace("</application>", service + "</application>", 1)
    xml = xml.replace("</manifest>", queries + "</manifest>", 1)
if ".AgentService" not in xml:
    xml = xml.replace("</application>", agent + "</application>", 1)
shizuku = '''<provider android:name="rikka.shizuku.ShizukuProvider"
            android:authorities="${applicationId}.shizuku"
            android:multiprocess="false" android:enabled="true" android:exported="true"
            android:permission="android.permission.INTERACT_ACROSS_USERS_FULL"/>
        <meta-data android:name="moe.shizuku.client.V3_SUPPORT" android:value="true"/>
    '''
if "ShizukuProvider" not in xml:
    xml = xml.replace("</application>", shizuku + "</application>", 1)
    xml = xml.replace("</manifest>", '<uses-permission android:name="moe.shizuku.manager.permission.API_V23"/><queries><package android:name="moe.shizuku.privileged.api"/></queries></manifest>', 1)
if ".NoticeService" not in xml:
    xml = xml.replace("</application>", notice + "</application>", 1)
open(path, "w", encoding="utf-8").write(xml)
PY
GRADLE=android/app/build.gradle
if ! grep -q "dev.rikka.shizuku" "$GRADLE"; then
  printf '\ndependencies {\n    implementation "dev.rikka.shizuku:api:13.1.5"\n    implementation "dev.rikka.shizuku:provider:13.1.5"\n}\n' >> "$GRADLE"
fi
echo "应用锁机已装入"
