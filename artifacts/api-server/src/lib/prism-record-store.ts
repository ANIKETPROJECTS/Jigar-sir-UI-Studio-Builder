export type ClientRecordStore = "legacy" | "independent-web";

export function clientRecordStore(userId: number, clientId: number): ClientRecordStore {
  if (clientId < 0 || (clientId === 0 && userId < 0)) return "independent-web";
  return "legacy";
}

export function isNewIndependentWebClientId(clientId: number): boolean {
  return clientId === 0 || clientId === -1;
}
