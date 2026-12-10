import React, { useEffect, useState } from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { getToken } from '../services/apiClient';

export default function ProofImage({ uri, style, resizeMode = 'contain' }) {
  const [source, setSource] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      const value = String(uri || '');
      if (!value) {
        if (alive) setSource(null);
        return;
      }
      if (/^(data:|file:|content:|ph:|blob:|assets-library:)/i.test(value)) {
        if (alive) setSource({ uri: value });
        return;
      }
      const token = await getToken();
      const sep = value.includes('?') ? '&' : '?';
      const withToken = token ? `${value}${sep}access_token=${encodeURIComponent(token)}` : value;
      if (alive) setSource({ uri: withToken, headers: token ? { Authorization: `Bearer ${token}` } : undefined });
    })();
    return () => { alive = false; };
  }, [uri]);
  if (!source) return null;
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel="Open delivery photo">
        <Image source={source} style={style} resizeMode={resizeMode} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          <Pressable style={styles.close} onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close photo" hitSlop={10}>
            <Text style={styles.closeText}>×</Text>
          </Pressable>
          <Image source={source} style={styles.large} resizeMode="contain" />
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.88)', justifyContent: 'center', padding: 16 },
  close: { position: 'absolute', top: 48, right: 18, zIndex: 2, width: 44, height: 44, borderRadius: 22, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#153047', fontSize: 32, lineHeight: 36, fontWeight: '500' },
  large: { width: '100%', height: '78%' },
});
