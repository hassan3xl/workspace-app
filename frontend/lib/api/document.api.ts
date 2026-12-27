import { apiService } from "../services/apiService";
import { getFallbackAccessToken } from "../utils/session";

export const documentApi = {
  getDocuments: async (workspaceId: string) => {
    const res = await apiService.get(
      `/workspaces/${workspaceId}/documents/`
    );
    return res;
  },

  uploadDocument: async (workspaceId: string, formData: FormData) => {
    const res = await apiService.post(
      `/workspaces/${workspaceId}/documents/`,
      formData
    );
    return res;
  },

  deleteDocument: async (workspaceId: string, documentId: string) => {
    const res = await apiService.delete(
      `/workspaces/${workspaceId}/documents/${documentId}/`
    );
    return res;
  },

  /**
   * Download a document by triggering a browser download via the BFF proxy.
   */
  downloadDocument: async (
    workspaceId: string,
    documentId: string,
    fileName: string
  ) => {
    const headers: Record<string, string> = {};
    const fallbackToken = getFallbackAccessToken();
    if (fallbackToken) {
      headers.Authorization = `Bearer ${fallbackToken}`;
    }

    const response = await fetch(
      `/api/proxy/workspaces/${workspaceId}/documents/${documentId}/download/`,
      {
        method: "GET",
        credentials: "include",
        headers,
      }
    );

    if (!response.ok) {
      throw new Error("Failed to download document.");
    }

    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    a.remove();
  },
};
