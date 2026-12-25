import { AppEnvironment } from '../config/environment';
import { apiClient } from './apiClient';

import { Platform } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';

export interface StoredDocument {
  documentNo: string;
  documentName: string;
  imageUrl: string;
  byteSize: number;
}

function absoluteImageUrl(path: string): string {
  if (!path) return path;
  const origin = AppEnvironment.baseUrl.replace(/\/api\/?$/, '');
  // Rewrite legacy dead Render document URLs to our own VM origin.
  const renderMatch = path.match(/^https?:\/\/[^/]*onrender\.com(\/api\/documents\/.+)$/i);
  if (renderMatch) {
    return `${origin}${renderMatch[1]}`;
  }
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * Returns the backend 300x300 JPEG thumbnail URL for document-backed images
 * to keep list/grid feeds fast and memory-light. External URLs pass through unchanged.
 */
function thumbnailImageUrl(path: string): string {
  if (!path) return path;
  const abs = absoluteImageUrl(path);
  return abs.replace(/(\/api\/documents\/[^/?#]+)\/image(?=$|[?#])/i, '$1/thumb');
}

class DocumentService {
  async upload(
    uri: string,
    fileName = 'photo.jpg',
    assign?: 'profile',
    maxWidth = 1200,
  ): Promise<StoredDocument> {
    const manipResult = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: maxWidth } }],
      {
        compress: 0.72,
        format: ImageManipulator.SaveFormat.JPEG,
      },
    );

    const form = new FormData();
    if (Platform.OS === 'web') {
      const response = await fetch(manipResult.uri);
      const blob = await response.blob();
      form.append('file', blob, fileName);
    } else {
      form.append('file', {
        uri: manipResult.uri,
        name: fileName,
        type: 'image/jpeg',
      } as any);
    }
    const query = assign === 'profile' ? '?assign=profile' : '';
    const res = await apiClient.post<any>(`/documents${query}`, form);
    const data = res.data?.data || res.data;
    return {
      documentNo: data.documentNo,
      documentName: data.documentName,
      imageUrl: absoluteImageUrl(data.imageUrl),
      byteSize: data.byteSize,
    };
  }

  async remove(documentNo: string): Promise<void> {
    await apiClient.delete(`/documents/${documentNo}`);
  }
}

export const documentService = new DocumentService();
export { absoluteImageUrl, thumbnailImageUrl };
