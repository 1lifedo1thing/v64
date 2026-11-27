#!/bin/sh
# ARMv7 test applications and native install probe, using local link stubs.
set -eu
out=${1:?usage: build-apps.sh output-directory}
version=${V86_FIXTURE_VERSION:-1}
case "$version" in ''|*[!0-9]*) echo "V86_FIXTURE_VERSION must be numeric" >&2; exit 2;; esac
src=$(dirname "$0")
mkdir -p "$out"
stub() {
    cat > "$out/lib$1.tbd" <<STUB
--- !tapi-tbd-v3
archs: [ armv7 ]
platform: ios
install-name: $2
exports:
  - archs: [ armv7 ]
    symbols: [ $3 ]
...
STUB
}
stub System /usr/lib/libSystem.B.dylib '_printf, _snprintf, _strcmp, _memcmp, _strlen, _memcpy, _memset, _malloc, _calloc, _free, _open, _close, _read, _write, _dup2, _fsync, _unlink, _mkdir, _usleep, _sync, _syslog, _dlopen, _dlsym, _dlerror, _pthread_create, _pthread_detach, _posix_spawn, _waitpid, _lseek, _CC_SHA1, _CC_SHA256_Init, _CC_SHA256_Update, _CC_SHA256_Final, _CCHmac, _rename, _chown, _chmod, _flock, _socket, _connect, _ioctl, _getsockopt, _fcntl, _getpid, _gethostbyname, _setsockopt, ___error, __dyld_get_image_header, dyld_stub_binder'
stub objc /usr/lib/libobjc.A.dylib '_objc_getClass, _object_getClass, _sel_registerName, _objc_allocateClassPair, _objc_registerClassPair, _class_addMethod, _objc_msgSend, _objc_autoreleasePoolPush, _objc_autoreleasePoolPop'
stub CoreFoundation /System/Library/Frameworks/CoreFoundation.framework/CoreFoundation '_CFStringCreateWithCString, _CFStringGetCString, _CFDictionaryCreateMutable, _CFDictionaryCreateMutableCopy, _CFDictionarySetValue, _CFDictionaryGetValue, _CFDictionaryGetCount, _CFURLCreateWithFileSystemPath, _CFBundleCreate, _CFBundleCopyExecutableURL, _CFURLGetFileSystemRepresentation, _CFRelease, _CFShow, _CFDataCreate, _CFPropertyListCreateWithData, _kCFBooleanTrue, _kCFTypeDictionaryKeyCallBacks, _kCFTypeDictionaryValueCallBacks'
stub UIKit /System/Library/Frameworks/UIKit.framework/UIKit '_UIApplicationMain'
stub OpenGLES /System/Library/Frameworks/OpenGLES.framework/OpenGLES '_glGetActiveAttrib, _glGetActiveUniform, _glGetUniformLocation, _glUniform4fv, _kEAGLDrawablePropertyColorFormat, _kEAGLColorFormatRGB565, _glCheckFramebufferStatus, _glGenRenderbuffers, _glBindRenderbuffer, _glGenFramebuffers, _glBindFramebuffer, _glFramebufferRenderbuffer, _glGetRenderbufferParameteriv, _glViewport, _glClearColor, _glClear, _glCreateShader, _glShaderSource, _glCompileShader, _glCreateProgram, _glAttachShader, _glBindAttribLocation, _glLinkProgram, _glUseProgram, _glVertexAttribPointer, _glEnableVertexAttribArray, _glDrawArrays, _glGetError, _glEnable, _glMatrixMode, _glLoadIdentity, _glOrthof, _glTranslatex, _glPushMatrix, _glPopMatrix, _glGetFloatv, _glGetFixedv, _glGetIntegerv, _glVertexPointer, _glTexCoordPointer, _glColorPointer, _glEnableClientState, _glDisableClientState, _glColor4ub, _glDrawElements, _glGenBuffers, _glBindBuffer, _glBufferData, _glDeleteBuffers, _glGenTextures, _glBindTexture, _glTexImage2D, _glTexParameteri, _glTexParameteriv, _glTexEnvi, _glDisable, _glDrawTexivOES, _glReadPixels, _glLightfv, _glGetLightxv, _glCompressedTexImage2D, _glDeleteRenderbuffers, _glDeleteFramebuffers, _glDeleteProgram, _glDeleteShader, _glFinish'
compile() { xcrun clang -target armv7-apple-ios6.0 -marm -Os -fPIC -ffreestanding -fno-stack-protector -I "$src" "$@"; }
link() { xcrun ld -arch armv7 -segalign 0x1000 -headerpad 0x400 -platform_version ios 6.0 6.1 -L "$out" -lSystem -lobjc -lCoreFoundation "$@"; }
compile -c "$src/app-agent.c" -o "$out/app-agent.o"
compile -c "$src/app-service.c" -o "$out/app-service.o"
link -o "$out/v86-app-agent" "$out/app-agent.o" "$out/app-service.o"
codesign -f -s - --identifier org.v86.app-agent --entitlements "$src/app-agent.entitlements.plist" --digest-algorithm=sha1,sha256 "$out/v86-app-agent"
compile -c "$src/app-bootstrap.c" -o "$out/app-bootstrap.o"
link -dylib -install_name /usr/lib/libv86appbootstrap.dylib -o "$out/libv86appbootstrap.dylib" "$out/app-bootstrap.o"
codesign -f -s - --identifier org.v86.app-bootstrap --digest-algorithm=sha1,sha256 "$out/libv86appbootstrap.dylib"
compile -c "$src/install-policy.c" -o "$out/install-policy.o"
link -dylib -install_name /usr/lib/libv86install.dylib -o "$out/libv86install.dylib" "$out/install-policy.o"
codesign -f -s - --identifier org.v86.install-policy --digest-algorithm=sha1,sha256 "$out/libv86install.dylib"
compile -DV86_NATIVE_IOS9 -c "$src/app-agent.c" -o "$out/app-agent-ios9.o"
compile '-DV86_IOS_BUILD="13G37"' -c "$src/app-service.c" -o "$out/app-service-ios9.o"
link -o "$out/v86-app-agent-ios9" "$out/app-agent-ios9.o" "$out/app-service-ios9.o"
codesign -f -s - --identifier org.v86.app-agent --entitlements "$src/app-agent.entitlements.plist" --digest-algorithm=sha1,sha256 "$out/v86-app-agent-ios9"
compile -DV86_NATIVE_IOS9 -c "$src/install-policy.c" -o "$out/install-policy-ios9.o"
link -dylib -install_name /usr/lib/libv86install.dylib -o "$out/libv86install-ios9.dylib" "$out/install-policy-ios9.o"
codesign -f -s - --identifier org.v86.install-policy --digest-algorithm=sha1,sha256 "$out/libv86install-ios9.dylib"
stub IOKit /System/Library/Frameworks/IOKit.framework/Versions/A/IOKit '_IOServiceGetMatchingService, _IOServiceMatching, _IORegistryEntrySetCFProperty, _IOObjectRelease'
compile -c "$src/n94-platform.c" -o "$out/n94-platform.o"
for ios in 6 9; do
    if [ "$ios" = 6 ]; then minimum=6.0; sdk=6.1; else minimum=9.0; sdk=9.3; fi
    xcrun ld -dylib -install_name /usr/lib/libv86n94platform.dylib -arch armv7 -segalign 0x1000 -platform_version ios "$minimum" "$sdk" -L "$out" \
        -lSystem -lCoreFoundation -lIOKit -o "$out/v86-n94-platform-ios$ios" "$out/n94-platform.o"
    codesign -f -s - --identifier org.v86.n94-platform \
        --digest-algorithm=sha1,sha256 "$out/v86-n94-platform-ios$ios"
done
for variant in Install GLES1 GLES2 GLES565 Network Volume Tiles; do
    app="$out/Payload/V86${variant}Test.app"
    mkdir -p "$app"
    flag=
    if [ "$variant" = GLES1 ]; then flag="-DV86_GLES_TEST -DV86_GLES1_TEST"; fi
    if [ "$variant" = GLES2 ]; then flag=-DV86_GLES_TEST; fi
    if [ "$variant" = GLES565 ]; then flag="-DV86_GLES_TEST -DV86_RGB565_TEST"; fi
    if [ "$variant" = Network ]; then flag=-DV86_NETWORK_TEST; fi
    if [ "$variant" = Volume ]; then flag=-DV86_VOLUME_TEST; fi
    test_source=test-app.c
    if [ "$variant" = Tiles ]; then test_source=test-tiles.c; fi
    compile $flag -DV86_FIXTURE_VERSION="$version" -c "$src/$test_source" -o "$out/test-$variant.o"
    link -o "$app/V86Test" "$out/test-$variant.o" -lUIKit -lOpenGLES
    cat > "$app/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>org.v86.${variant}Test</string>
<key>CFBundleName</key><string>V86${variant}Test</string>
<key>CFBundleDisplayName</key><string>V86 ${variant} Test</string>
<key>CFBundleExecutable</key><string>V86Test</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>$version</string>
<key>CFBundleShortVersionString</key><string>$version.0</string>
<key>MinimumOSVersion</key><string>6.0</string>
<key>LSRequiresIPhoneOS</key><true/>
<key>UIDeviceFamily</key><array><integer>1</integer></array>
<key>UIRequiredDeviceCapabilities</key><array><string>armv7</string></array>
</dict></plist>
PLIST
    plutil -convert binary1 "$app/Info.plist"
    cat > "$out/test-$variant.entitlements.plist" <<PLIST
<plist version="1.0"><dict><key>application-identifier</key><string>org.v86.${variant}Test</string></dict></plist>
PLIST
    codesign -f -s - --identifier "org.v86.${variant}Test" --entitlements "$out/test-$variant.entitlements.plist" --digest-algorithm=sha1,sha256 "$app"
    (cd "$out" && /usr/bin/zip -q -r "V86${variant}Test.ipa" "Payload/V86${variant}Test.app")
done
