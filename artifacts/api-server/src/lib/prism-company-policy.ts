import type { PrismBootstrap } from "@workspace/api-zod";

export function filterCompanySnapshot(
  snapshot: PrismBootstrap,
  records: Array<{ EntityType: string; EntityId: number | string }>,
  memberIds: Array<number | string>,
): PrismBootstrap {
  const keys = new Set(records.map(row => `${row.EntityType.trim()}:${Number(row.EntityId)}`));
  const users = new Set(memberIds.map(Number));
  const belongs = (type: string, id: number) => keys.has(`${type}:${id}`);
  return {
    ...snapshot,
    users: snapshot.users.filter(row => users.has(row.UserId)),
    customers: snapshot.customers.filter(row => belongs("client", row.CustId)),
    contacts: snapshot.contacts.filter(row => belongs("contact", row.ContId) && belongs("client", row.fkCustId)),
    projects: snapshot.projects.filter(row => belongs("project", row.ProjId) && belongs("client", row.fkCustId)),
    enquiries: snapshot.enquiries.filter(row => belongs("enquiry", row.EnquiryId) && belongs("client", row.fkCustId)),
    interactions: snapshot.interactions.filter(row => belongs("interaction", row.InteractionId) && belongs("enquiry", row.fkEnquiryId)),
    quotes: snapshot.quotes.filter(row => belongs("quote", row.QuoteId) && belongs("enquiry", row.fkEnquiryId)),
    clientCredits: snapshot.clientCredits?.filter(row => belongs("client", row.CustId)),
    archiveItems: snapshot.archiveItems.filter(row => belongs(row.EntityType, row.EntityId)),
    archivedKeys: snapshot.archivedKeys.filter(key => keys.has(key)),
  };
}
