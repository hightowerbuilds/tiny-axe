import React from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { THINKING_HTML } from './ascii.generated';

// Decorative ASCII ridges drawn with Pretext. React Native has no Canvas, WebKit does.
export default function Thinking() {
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      testID="thinking-art" style={styles.frame}>
      <WebView source={{ html: THINKING_HTML }} originWhitelist={['*']} scrollEnabled={false} bounces={false}
        allowsLinkPreview={false} onShouldStartLoadWithRequest={request => request.url === 'about:blank'}
        style={styles.clear} containerStyle={styles.clear} />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { height: 56, width: '100%', overflow: 'hidden' },
  clear: { backgroundColor: 'transparent' },
});
