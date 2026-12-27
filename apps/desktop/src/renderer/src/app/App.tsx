import { useEffect } from 'react'
import { accountIntents } from '@/features/account/intent'
import { commandIntents } from '@/features/commands/intent'
import { documentIntents } from '@/features/document/intent'
import { SourceView, TabBarView } from '@/features/document/view'
import { OutlineView } from '@/features/outline/view'
import { PreviewView } from '@/features/preview/view'
import { serverStatusIntents } from '@/features/server-status/intent'
import { settingsIntents } from '@/features/settings/intent'
import { projectIntents } from '@/features/project/intent'
import { FilesView } from '@/features/project/view'
import { SearchView } from '@/features/search/view'
import { SharedDocsView } from '@/features/shared-docs/view'
import { Sidebar, WindowTitle, Workbench } from '@/features/workbench/view'
import { Dialogs } from './dialogs'
import { StatusBar } from './StatusBar'
import { Toolbar } from './Toolbar'

/** Composition root of the renderer: toolbar, the three columns and the tabs, status bar. */
export function App() {
  useEffect(() => {
    // The account needs to know how the server signs people in, so it waits for the first check.
    void serverStatusIntents.start().then(() => accountIntents.restore())
    // The window is going away: write the drafts now, not after the persist delay.
    const flush = () => {
      projectIntents.rememberOpenFiles()
      void documentIntents.closeAll()
    }
    window.addEventListener('beforeunload', flush)
    const stopCommands = commandIntents.listen()
    const stopSettings = settingsIntents.start()
    return () => {
      window.removeEventListener('beforeunload', flush)
      stopCommands()
      stopSettings()
    }
  }, [])

  return (
    <div className="flex h-full flex-col">
      <WindowTitle />
      <Toolbar />
      <Workbench
        files={
          <Sidebar
            files={
              <>
                <FilesView />
                <SharedDocsView />
              </>
            }
            search={<SearchView />}
            outline={<OutlineView />}
          />
        }
        tabs={<TabBarView />}
        source={<SourceView />}
        preview={<PreviewView />}
      />
      <StatusBar />
      <Dialogs />
    </div>
  )
}
