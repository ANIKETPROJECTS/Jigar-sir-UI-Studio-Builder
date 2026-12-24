export type ClientRecordStore = "legacy" | "independent-web";

// New customer/contact records always belong in the existing Prism tables.
export function clientRecordStore(_userId: number, _clientId: number): ClientRecordStore {
  return "legacy";
}

export function isNewIndependentWebClientId(clientId: number): boolean {
  return clientId === 0 || clientId === -1;
}
