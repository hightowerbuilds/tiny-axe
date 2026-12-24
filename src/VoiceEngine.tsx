import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import Constants from 'expo-constants';
import { WebView } from 'react-native-webview';
import type { EngineProps } from './voice';

// Expo Go loads the single-threaded speech runtime from this project's Metro server.
const host = Constants.expoConfig?.hostUri;
const scheme = host?.endsWith('.on.expo.app') || host?.endsWith('.exp.direct') ? 'https' : 'http';
const source = { uri: scheme + '://' + host + '/voice/index.html' };

export default function VoiceEngine({ job, onReply }: EngineProps) {
  const frame = useRef<WebView<object>>(null);
  useEffect(() => {
    if (job) frame.current?.injectJavaScript('window.tinyAxeAudio(' + JSON.stringify(job) + ');true;');
  }, [job]);

  useEffect(() => {
    if (!host) onReply({ type: 'failed' });
  }, [onReply]);
  if (!host) return null;
  const failed = () => onReply({ type: 'failed' });
  // Keep WebKit mounted in the window. A hidden view can suspend worker messages.
  return (
    <View pointerEvents="none" accessibilityElementsHidden style={{ position: 'absolute', width: 2, height: 2 }}>
      <WebView<object> ref={frame} source={source} scrollEnabled={false}
        style={{ backgroundColor: 'transparent' }} containerStyle={{ backgroundColor: 'transparent' }}
        onShouldStartLoadWithRequest={request => request.url === source.uri}
        onError={failed} onHttpError={failed} onContentProcessDidTerminate={failed}
        onMessage={({ nativeEvent }) => {
          if (nativeEvent.url !== source.uri) return;
          try { onReply(JSON.parse(nativeEvent.data)); } catch { failed(); }
        }}
      />
    </View>
  );
}
