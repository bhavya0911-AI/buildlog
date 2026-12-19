import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { BuildlogApi } from '@shared/types'

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)
const listen = <T>(channel: string) => (listener: (value: T) => void) => {
  const handler = (_event: IpcRendererEvent, value: T) => listener(value)
  ipcRenderer.on(channel, handler)
  return () => void ipcRenderer.off(channel, handler)
}

const api: BuildlogApi = {
  platform: process.platform,
  listProjects: call('projects'),
  arrange: call('arrange'),
  renameSession: call('rename-session'),
  renameProject: call('rename-project'),
  deleteSession: call('delete-session'),
  deleteProject: call('delete-project'),
  restoreDeleted: call('restore-deleted'),
  listEntries: call('entries'),
  getEntry: call('entry'),
  getUsage: call('usage'),
  getPlanLimits: call('plan-limits'),
  search: call('search'),
  searchSession: call('search-session'),
  getSyncStatus: call('sync-status'),
  syncNow: call('sync-now'),
  getSettings: call('settings'),
  updateSettings: call('update-settings'),
  addRoot: call('add-root'),
  getDataInfo: call('data-info'),
  revealData: call('reveal-data'),
  revealTranscript: call('reveal-transcript'),
  getClaudeStatus: call('claude-status'),
  getDoc: call('doc'),
  estimateAi: call('estimate'),
  generateDoc: call('generate-doc'),
  listQuestions: call('questions'),
  ask: call('ask'),
  clearQuestions: call('clear-questions'),
  cancelAi: call('cancel-ai'),
  exportSession: call('export'),
  getWhatsNew: call('whats-new'),
  getPlan: call('plan'),
  savePlan: call('save-plan'),
  savePlanNow: (projectId, doc) => ipcRenderer.sendSync('save-plan-now', projectId, doc) === true,
  storySetup: call('story-setup'),
  estimateStory: call('story-estimate'),
  generateStory: call('story-generate'),
  getStory: call('story'),
  getStorySources: call('story-sources'),
  saveStorySection: call('story-save-section'),
  undoStoryDoc: call('story-undo'),
  rewriteStorySection: call('story-rewrite-section'),
  writeInterviewNotes: call('story-interview'),
  dismissStoryCheck: call('story-dismiss-check'),
  deleteStory: call('story-delete'),
  exportStory: call('story-export'),
  listChats: call('chats'),
  startChat: call('start-chat'),
  sendChat: call('send-chat'),
  answerChat: call('answer-chat'),
  stopChat: call('stop-chat'),
  setChatOptions: call('chat-options'),
  chatElsewhere: call('chat-elsewhere'),
  chooseFolder: call('choose-folder'),
  onChatEvent: listen('chat-event'),
  onPlanLimits: listen('plan-limits'),
  onChanged: listen('changed'),
  onSyncStatus: listen('sync-status'),
  onAiEvent: listen('ai-event'),
}

contextBridge.exposeInMainWorld('buildlog', api)
