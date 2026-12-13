import { CURRENT_USER_ID, type Project } from '@/mock/live-data';

export const blankProject = (fkCustId = 0, fkInChargeUserId = CURRENT_USER_ID): Project => ({
  ProjId: 0, fkCustId, fkContId: -1, ProjName: '', ProjAlias: '', ProjType: 'Movie', DealHrs: 0, DealMin: 0, Notes: '', Active: 'Y', fkProjStatusId: null,
  FullProjName: '', MktStatus: 'Discussion', fkInChargeUserId, fkProjectInChargeUserId: null, projectEmployeeAssignmentRestricted: false, fkEnquiryId: null, PackageFlg: 'N', DiscountGiven: 0, DiscountToAdjust: 0, DiscountAdjusted: 0,
  AllowJobEntry: 'N', AllowChallan: 'N', Credits: '', Estimates: [], Roles: [], Links: [], fkUserIDO: 1, fkUserID: 1, CreateDate: '', ModifiedDate: '',
});
