import { inject, Injectable, signal } from '@angular/core';
import { NGX_FACE_ID_CONFIG } from '@utamuratov/ngx-face-id/config';
import * as faceapi from 'face-api.js';
import { defer, Observable } from 'rxjs';

export type FaceVerifyStatus = 'PASS' | 'SHUBHALI' | 'FAIL';

export interface FaceVerifyResult {
  distance: number;
  similarity: number;
  status: FaceVerifyStatus;
  verySimilarFaceOrderIndex?: number;
  verySimilarFaceDistance?: number;
  veryStrangeFaceOrderIndex?: number;
  maxStrangeFaceDistance?: number;
  avgDistance?: number;
  details?: {
    distances: number[];
    similarities: number[];
  };
}

@Injectable({ providedIn: 'root' })
export class FaceIdService {
  private config = inject(NGX_FACE_ID_CONFIG);

  faceRecognationResult = signal<{
    similarity?: number;
    distance?: number;
    isChecking: boolean;
  } | null>(null);

  isLoadedModels = false;
  private modelsLoadingPromise?: Promise<void>;
  async loadModels(): Promise<void> {
    if (this.isLoadedModels) {
      return;
    }

    if (this.modelsLoadingPromise) {
      return this.modelsLoadingPromise;
    }

    const MODEL_URL = this.config.modelsUrl;

    // Modellar (~12 MB) har safar serverdan yuklanmasligi uchun Cache Storage'da saqlanadi
    this.modelsLoadingPromise = Promise.all([
      this.loadNet(faceapi.nets.tinyFaceDetector, MODEL_URL, 'tiny_face_detector_model'),
      this.loadNet(faceapi.nets.ssdMobilenetv1, MODEL_URL, 'ssd_mobilenetv1_model'),
      this.loadNet(faceapi.nets.faceLandmark68Net, MODEL_URL, 'face_landmark_68_model'),
      this.loadNet(faceapi.nets.faceRecognitionNet, MODEL_URL, 'face_recognition_model'),
    ])
      .then(() => {
        this.isLoadedModels = true;
      })
      .catch((error) => {
        this.modelsLoadingPromise = undefined;
        throw error;
      });

    return this.modelsLoadingPromise;
  }

  private async loadNet(
    net: { loadFromWeightMap(weightMap: faceapi.tf.NamedTensorMap): void },
    baseUrl: string,
    modelName: string,
  ) {
    const manifestResponse = await this.cachedFetch(
      `${baseUrl}/${modelName}-weights_manifest.json`,
    );
    const manifest = await manifestResponse.json();

    const loadWeights = faceapi.tf.io.weightsLoaderFactory((paths) =>
      Promise.all(paths.map((path) => this.cachedFetch(path).then((res) => res.arrayBuffer()))),
    );

    net.loadFromWeightMap(await loadWeights(manifest, baseUrl));
  }

  // Modellar o'zgarsa versiyani oshiring — eski kesh o'chiriladi
  private static readonly MODELS_CACHE = 'face-api-models-v1';

  private async cachedFetch(url: string): Promise<Response> {
    if (!('caches' in window)) {
      return this.fetchOrThrow(url);
    }

    let cache: Cache;
    try {
      cache = await caches.open(FaceIdService.MODELS_CACHE);
      const cached = await cache.match(url);
      if (cached) {
        return cached;
      }
    } catch {
      return this.fetchOrThrow(url);
    }

    const response = await this.fetchOrThrow(url);
    if (response.ok) {
      cache.put(url, response.clone()).catch(() => undefined);
      this.deleteOldModelCaches();
    }
    return response;
  }

  private async fetchOrThrow(url: string): Promise<Response> {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Model yuklanmadi: (${response.status}) ${url}`);
    }
    return response;
  }

  private deleteOldModelCaches() {
    caches
      .keys()
      .then((keys) =>
        keys
          .filter((key) => key.startsWith('face-api-models-') && key !== FaceIdService.MODELS_CACHE)
          .forEach((key) => caches.delete(key)),
      )
      .catch(() => undefined);
  }

  async getDescriptor(img: HTMLImageElement) {
    const detection = await faceapi.detectSingleFace(img).withFaceLandmarks().withFaceDescriptor();

    if (!detection) {
      throw new Error('Yuz topilmadi');
    }

    return detection.descriptor;
  }

  async compareFaces(oldImg: HTMLImageElement, newImg: HTMLImageElement) {
    const descriptor1 = await this.getDescriptor(oldImg);
    const descriptor2 = await this.getDescriptor(newImg);

    const distance = faceapi.euclideanDistance(descriptor1, descriptor2);

    return distance;
  }

  distanceToSimilarity(distance: number): number {
    const maxDistance = 0.6; // amaliy tajribada yaxshi
    const similarity = Math.max(0, 1 - distance / maxDistance) * 100;
    return Math.round(similarity);
  }

  verify$(first: HTMLImageElement, second: HTMLImageElement): Observable<FaceVerifyResult> {
    return defer(async () => {
      const distance = await this.compareFaces(first, second);
      const similarity = this.distanceToSimilarity(distance);

      let status: FaceVerifyStatus;

      if (distance < 0.5) status = 'PASS';
      else if (distance < 0.6) status = 'SHUBHALI';
      else status = 'FAIL';

      return { distance, similarity, status };
    });
  }

  // ---------- ADVANCED USAGE ----------
  async getReferenceDescriptor(img: HTMLImageElement) {
    return this.getDescriptor(img);
  }

  async compareMultiple(reference: Float32Array, liveDescriptors: Float32Array[]) {
    const distances = liveDescriptors.map((d) => faceapi.euclideanDistance(reference, d));

    return distances;
  }

  evaluate(distances: number[]): FaceVerifyResult {
    const similarities = distances.map((d) => this.distanceToSimilarity(d));

    // 0.55 dan kichkina bolsa oradagi rasmlarda notogri tushib qolsa 0.56 ham qaytyapti. Shunga Pass lar sonini kamaytirish kerak yoki shu turgani maqul
    const minDistance = Math.min(...distances);
    const avgDistance = distances.reduce((a, b) => a + b, 0) / distances.length;

    let verySimilarFaceOrderIndex = 0;
    let verySimilarFaceDistance = 1;
    distances.forEach((d, index) => {
      if (d < verySimilarFaceDistance) {
        verySimilarFaceDistance = d;
        verySimilarFaceOrderIndex = index;
      }
    });

    let status: FaceVerifyStatus;

    // if (passCount >= 3 && avgDistance < 0.55) {
    // if (passCount === distances.length && avgDistance < 0.55) {
    // if (passCount === distances.length && avgDistance < 0.52) {
    // if (passCount === distances.length && avgDistance < 0.51) {
    // if (passCount >= 3 && avgDistance < 0.52) {
    if (verySimilarFaceDistance < 0.45) {
      status = 'PASS';
    } else if (verySimilarFaceDistance < 0.52) {
      status = 'SHUBHALI';
    } else {
      status = 'FAIL';
    }

    // FaceID dan o'ta olmagan eng yomon distance indexi
    let veryStrangeFaceOrderIndex: number | undefined = undefined;
    let maxStrangeFaceDistance = 0.55;
    distances.forEach((d, index) => {
      if (d >= maxStrangeFaceDistance) {
        maxStrangeFaceDistance = d;
        veryStrangeFaceOrderIndex = index;
      }
    });

    return {
      distance: minDistance,
      similarity: this.distanceToSimilarity(avgDistance),
      status,
      verySimilarFaceOrderIndex,
      verySimilarFaceDistance,
      veryStrangeFaceOrderIndex,
      maxStrangeFaceDistance,
      avgDistance,
      details: { distances, similarities },
    };
  }

  verifyMultiple$(
    referenceImg: HTMLImageElement,
    liveImgs: HTMLImageElement[],
  ): Observable<FaceVerifyResult> {
    return defer(async () => {
      const referenceDesc = await this.getDescriptor(referenceImg);

      const liveDescs = [];
      for (const img of liveImgs) {
        liveDescs.push(await this.getDescriptor(img));
      }

      const distances = await this.compareMultiple(referenceDesc, liveDescs);

      return this.evaluate(distances);
    });
  }
}
