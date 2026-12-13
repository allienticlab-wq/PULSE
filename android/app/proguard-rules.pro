# Preserve Pulse native JS bridge methods under R8 minification
-keepclassmembers class in.xperiserv.pulse.PulseAndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*
