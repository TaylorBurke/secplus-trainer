import { BackupSection } from './BackupSection'
import { FlaggedSection } from './FlaggedSection'
import { DangerSection } from './DangerSection'
import { StudySection } from './StudySection'
import { SyncSection } from './SyncSection'

export function SettingsPage() {
  return (
    <div className="flex flex-col gap-4">
      <SyncSection />
      <StudySection />
      <BackupSection />
      <FlaggedSection />
      <DangerSection />
    </div>
  )
}
