import { BackupSection } from './BackupSection'
import { DangerSection } from './DangerSection'
import { StudySection } from './StudySection'
import { SyncSection } from './SyncSection'

export function SettingsPage() {
  return (
    <div className="flex flex-col gap-4">
      <SyncSection />
      <StudySection />
      <BackupSection />
      <DangerSection />
    </div>
  )
}
