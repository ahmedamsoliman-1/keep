# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile
# Keep the Android Keystore plugin reachable by name from Rust and keep the
# reflective @Command methods and @InvokeArg fields intact under R8.
-keep class space.aamsdn.keep_clipboard.SecureSessionPlugin { *; }
-keep class space.aamsdn.keep_clipboard.TokenArgs { *; }
-keep class space.aamsdn.keep_clipboard.SecretArgs { *; }
-keep class space.aamsdn.keep_clipboard.TokenResult { *; }
-keep class space.aamsdn.keep_clipboard.SecretResult { *; }
