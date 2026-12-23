/** An assignment a person holds on a day they asked off. */
export interface UserConflictInRange {
  eventDate: Date
  assignmentName: string
  responsibleName: string | null
}
