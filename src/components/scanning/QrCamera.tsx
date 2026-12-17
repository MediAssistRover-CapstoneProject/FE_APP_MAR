import React from 'react';
import { StyleSheet } from 'react-native';
import { CameraView } from 'expo-camera';

export type QrCameraProps = {
  onScan: (data: string) => void;
  onError: (message: string) => void;
};

export function QrCamera({ onScan, onError }: QrCameraProps) {
  return (
    <CameraView
      style={StyleSheet.absoluteFill}
      facing="back"
      barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
      onBarcodeScanned={({ data }) => onScan(data)}
      onMountError={() => onError('Không mở được camera. Kiểm tra quyền camera rồi quét lại.')}
    />
  );
}
