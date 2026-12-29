import { ApiError } from "./prism-database";

export function validateProjectPersistence(
  isNew: boolean,
  existingStatus: string | null,
  status: string,
  converting: boolean,
  enquiryId: number | null,
): void {
  if (isNew && status !== "Discussion" && !converting) {
    throw new ApiError(409, "Create the project as Discussion before confirming it through its enquiry.");
  }
  if (converting && (status !== "Project Approved" || enquiryId === null)) {
    throw new ApiError(400, "A confirmed conversion must reference its enquiry.");
  }
  if (existingStatus === "Discussion" && status !== "Discussion" && !converting) {
    throw new ApiError(409, "Use the enquiry conversion form to confirm this project.");
  }
}
