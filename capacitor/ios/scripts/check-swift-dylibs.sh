#!/bin/bash
# Usage: check-swift-dylibs.sh path/to/App.app
# Fails when the app binary or an embedded framework loads, non-weakly, a /usr/lib/swift dylib that iOS 15 (the
# deployment target) does not have: dyld then stops the app at launch on those devices. libswiftWebKit is the known
# case: it is the WebKit Swift overlay (Result/async evaluateJavaScript, callAsyncJavaScript, ...), absent before iOS 26.
# The allowlist holds only dylibs that are in iOS 15's /usr/lib/swift. Before adding one, check that iOS 15 has it;
# otherwise use the plain Objective-C API, or weak-link the dylib and gate its use with #available.
set -uo pipefail
app=$1
ios15=" Core Foundation Dispatch ObjectiveC Darwin CoreFoundation CoreGraphics UIKit QuartzCore Metal os CoreImage
  AVFoundation CoreMedia CoreAudio simd _Concurrency Network Accelerate CoreLocation Contacts Photos CoreData "
failed=0
bins=("$app/App")
for framework in "$app"/Frameworks/*.framework; do
  [ -d "$framework" ] && bins+=("$framework/$(basename "$framework" .framework)")
done
for bin in "${bins[@]}"; do
  echo "--- $(basename "$bin"): /usr/lib/swift loads (otool -L)"
  loads=$(otool -L "$bin" | grep '/usr/lib/swift/') || true
  echo "${loads:-(none)}"
  while read -r path rest; do
    [ -n "$path" ] || continue
    case "$rest" in *weak*) continue ;; esac
    name=${path#/usr/lib/swift/libswift}
    name=${name%.dylib}
    [[ " $(echo $ios15) " == *" $name "* ]] && continue
    echo "::error::$(basename "$bin") loads $path non-weakly; iOS 15 does not have it, so the app would not launch there"
    failed=1
  done <<< "$loads"
done
exit $failed
