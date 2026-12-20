export { MAX_REPAIR_PARTICIPANTS } from './types';

export type {
  AssignmentPair,
  BuildGraphResult,
  CardStatus,
  CostMatrixResult,
  DrawError,
  DrawErrorCode,
  DrawOptions,
  DrawResult,
  Exclusions,
  ExistingAssignment,
  MatchingGraph,
  Member,
  MemberStatus,
  MinCostMatchingResult,
  RandomIntFn,
  RepairError,
  RepairErrorCode,
  RepairInput,
  RepairOptions,
  RepairResult,
  RepairSuccess,
  RepairSummary,
  RepairedAssignment,
  RoomPhase,
  UserId,
  ValidationErrorCode,
  ValidationIssue,
  ValidationResult,
} from './types';

export { buildGraph, isValidMemberId } from './algorithms/buildGraph';
export { defaultRandomInt, shuffle } from './algorithms/shuffle';
export { createDraw } from './algorithms/createDraw';
export { validateDraw } from './algorithms/validateDraw';
export { buildCostMatrix } from './algorithms/buildCostMatrix';
export { solveMinCostMatching } from './algorithms/minCostMatching';
export { repairDraw, toRepairSummary } from './algorithms/repairDraw';

export { resolveCardStatus } from './repositories/matchingRepository';
export type {
  ActiveAssignmentView,
  AssignmentRecord,
  CardSnapshot,
  CommitDrawCommand,
  CommitRepairCommand,
  ExpectedCardState,
  ExpectedExistingAssignment,
  ExpectedMemberState,
  MatchingMember,
  MatchingRepository,
  MatchingRoom,
  MatchingSnapshot,
  RepositoryCommitResult,
  SaveExclusionsCommand,
} from './repositories/matchingRepository';
export { InMemoryMatchingRepository } from './repositories/inMemoryMatchingRepository';
export {
  DEFAULT_AWS_REGION,
  DYNAMODB_MAX_TRANSACTION_ITEMS,
  DynamoDBMatchingRepository,
  MatchingRepositoryError,
  assertValidTransactionItems,
  createDynamoMatchingRepositoryFromEnv,
} from './repositories/dynamoMatchingRepository';
export type {
  DynamoDBMatchingRepositoryOptions,
  MatchingRepositoryErrorKind,
} from './repositories/dynamoMatchingRepository';
export {
  ROOM_META_SK,
  buildIncomingAssignmentItem,
  buildOutgoingAssignmentItem,
  cardSortKey,
  exclusionsSortKey,
  incomingAssignmentSortKey,
  isWishlistReady,
  mapDynamoAssignment,
  mapDynamoCardSnapshot,
  mapDynamoExclusions,
  mapDynamoMember,
  mapDynamoRoom,
  memberSortKey,
  normalizeWishlist,
  outgoingAssignmentSortKey,
  roomPartitionKey,
} from './repositories/dynamoMappers';

export { handleMatchingEvent } from './lambdaRouter';
export type { HttpApiEvent, HttpApiResponse } from './lambdaRouter';

export { MatchingService } from './services/matchingService';
export type {
  AuthContext,
  MatchingServiceDeps,
  MyDrawOutput,
  RepairOutput,
  SaveExclusionsOutput,
  ServiceFailure,
  ServiceResult,
  ServiceSuccess,
  StartDrawOutput,
} from './services/matchingService';

export { saveExclusionsHandler } from './handlers/saveExclusions';
export type { ApiResult, SaveExclusionsRequest } from './handlers/saveExclusions';
export { startDrawHandler } from './handlers/startDraw';
export type { StartDrawRequest } from './handlers/startDraw';
export { getMyDrawHandler } from './handlers/getMyDraw';
export type { GetMyDrawRequest } from './handlers/getMyDraw';
export { repairAssignmentsHandler } from './handlers/repairAssignments';
export type { RepairAssignmentsRequest } from './handlers/repairAssignments';
