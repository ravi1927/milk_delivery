import React, { useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

const html = `<!DOCTYPE html><html><body><script>
function onMsg(event) {
  var raw = event && event.data;
  if (!raw) return;
  var msg;
  try { msg = JSON.parse(raw); } catch (e) { return; }
  if (!msg || !msg.dataUrl) return;
  var img = new Image();
  img.onload = function () {
    var canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    var pen = canvas.getContext('2d');
    pen.drawImage(img, 0, 0);
    var bar = Math.max(140, Math.round(img.height * 0.24));
    var size1 = Math.max(28, Math.round(img.width / 16));
    var size2 = Math.max(22, Math.round(size1 * 0.62));
    if (size1 + size2 + 48 > bar) {
      size1 = Math.max(22, Math.floor((bar - 48) * 0.56));
      size2 = Math.max(16, Math.floor((bar - 48) * 0.40));
    }
    pen.fillStyle = 'rgba(0,0,0,0.62)';
    pen.fillRect(0, img.height - bar, img.width, bar);
    pen.fillStyle = '#ffffff';
    pen.font = 'bold ' + size1 + 'px sans-serif';
    pen.fillText(String(msg.line1 || ''), 24, img.height - bar + size1 + 16);
    pen.font = 'bold ' + size2 + 'px sans-serif';
    pen.fillText(String(msg.line2 || ''), 24, img.height - 20);
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify({ image: canvas.toDataURL('image/jpeg', 0.82) }));
  };
  img.onerror = function () {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify({ error: 'photo' }));
  };
  img.src = msg.dataUrl;
}
document.addEventListener('message', onMsg);
window.addEventListener('message', onMsg);
</script></body></html>`;

export function usePhotoStamp() {
  const webRef = useRef(null);
  const waiters = useRef([]);
  const ready = useRef(false);

  const stamp = (dataUrl, line1, line2) => new Promise((resolve, reject) => {
    const job = { resolve, reject, dataUrl, line1, line2, timer: null };
    job.timer = setTimeout(() => {
      waiters.current = waiters.current.filter((item) => item !== job);
      reject(new Error('Could not write the litres on the photo.'));
    }, 12000);
    waiters.current.push(job);
    if (ready.current) webRef.current?.postMessage(JSON.stringify({ dataUrl, line1, line2 }));
  });

  const onMessage = (event) => {
    let data = {};
    try { data = JSON.parse(event.nativeEvent.data); } catch { data = {}; }
    const job = waiters.current.shift();
    if (!job) return;
    clearTimeout(job.timer);
    if (data.image) job.resolve(data.image);
    else job.reject(new Error('Could not write the litres on the photo.'));
  };

  const flush = () => {
    ready.current = true;
    waiters.current.forEach((job) => webRef.current?.postMessage(JSON.stringify({ dataUrl: job.dataUrl, line1: job.line1, line2: job.line2 })));
  };

  const view = (
    <View style={styles.hidden} pointerEvents="none">
      <WebView
        ref={webRef}
        source={{ html }}
        onLoadEnd={flush}
        onMessage={onMessage}
        originWhitelist={['*']}
        javaScriptEnabled
      />
    </View>
  );

  return { stamp, view };
}

const styles = StyleSheet.create({
  hidden: { width: 1, height: 1, opacity: 0, position: 'absolute' },
});
