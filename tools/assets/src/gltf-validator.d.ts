declare module "gltf-validator" {
  export interface ValidationIssue {
    readonly code: string;
    readonly message: string;
    readonly severity: 0 | 1 | 2 | 3;
    readonly pointer?: string;
  }
  export interface ValidationReport {
    readonly uri?: string;
    readonly issues: {
      readonly numErrors: number;
      readonly numWarnings: number;
      readonly numInfos: number;
      readonly numHints: number;
      readonly messages: readonly ValidationIssue[];
      readonly truncated: boolean;
    };
    readonly info?: {
      readonly version?: string;
      readonly generator?: string;
      readonly drawCallCount?: number;
      readonly totalTriangleCount?: number;
      readonly totalVertexCount?: number;
    };
  }
  export interface ValidationOptions {
    readonly uri?: string;
    readonly maxIssues?: number;
    readonly externalResourceFunction?: (uri: string) => Promise<Uint8Array>;
  }
  const validator: {
    validateBytes(data: Uint8Array, options?: ValidationOptions): Promise<ValidationReport>;
    validateString(json: string, options?: ValidationOptions): Promise<ValidationReport>;
  };
  export default validator;
}
