import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppearanceSettings,
  CalibrationTourState,
  CollaboratorPresence,
  DiagnosticCriterion,
  DiagnosticData,
  DiagnosticRecommendation,
  DocumentOcclusionRecord,
  DocumentRecord,
  DocumentShareRecord,
  DocumentType,
  FolderColor,
  FolderRecord,
  FriendshipRecord,
  LearnerProfile,
  PersistedPlanState,
  RouteSegment,
  RouteStep,
  Sq3rDocumentState,
  StickyNoteRecord,
  StrategyMatchSuggestion,
  StudyPlanResult,
  StudySettings,
  StudyStrategyId,
  StudyWorkDraft,
  TaskRecord,
  ToastItem,
  UserProfile,
  WorkShareRecord,
} from './types/studyflow';
import {
  DEFAULT_STUDY_SETTINGS,
  applyStrategyToSettings,
  getStrategyDescriptor,
} from './lib/studyMethods';
import {
  DEFAULT_APPEARANCE,
  applyAppearanceToDocument,
  resolveAppearance,
} from './lib/themes';
import {
  DEFAULT_LEARNER_PROFILE,
  mergeReadingSample,
} from './lib/diagnosticEngine';
import {
  advanceCalibrationTour,
  buildCalibrationSessionMetric,
  createCalibrationTour,
} from './lib/calibration';
import { formatErrorMessageEs } from './lib/errorMessages';
import {
  generateStudyRoute,
  getDefaultDeadlineLocalString,
  redistributeStrictTimeboxSteps,
} from './lib/routePlanner';
import {
  clearAllLocalData,
  dbDelete,
  dbGet,
  dbGetAll,
  dbPut,
  getSetting,
  loadLocalSnapshot,
  setSetting,
} from './lib/localDb';
import {
  detectDocumentType,
  extractDocumentPageCount,
} from './lib/documentUtils';
import { isSupabaseConfigured, supabase } from './lib/supabaseClient';
import {
  cloudDeleteDocument,
  cloudDeleteFolder,
  cloudDeleteNote,
  cloudDeleteOcclusion,
  cloudDeleteTask,
  cloudDeleteWork,
  cloudSavePlanState,
  cloudSaveStudySettings,
  cloudUpsertDocument,
  cloudUpsertFolder,
  cloudUpsertNote,
  cloudUpsertOcclusion,
  cloudUpsertTask,
  cloudUpsertWork,
  downloadDocumentBinaryFromCloud,
  fetchCloudSnapshot,
  uploadDocumentBinaryToCloud,
} from './lib/cloudSync';
import {
  StudyBlockTelemetry,
  TimerProvider,
  useTimer,
} from './context/TimerContext';
import { AppModule, Navbar } from './components/Navbar';
import { buildRoutePath, parseRouteFromLocation } from './lib/routes';
import { DocumentSidebar } from './components/DocumentSidebar';
import { WorksSidebar } from './components/writer/WorksSidebar';
import { DocumentViewer } from './components/DocumentViewer';
import { PomodoroAndPlanner } from './components/PomodoroAndPlanner';
import { KanbanBoard } from './components/KanbanBoard';
import { StudyWriter } from './components/writer/StudyWriter';
import { AcademicTemplate } from './components/writer/AcademicTemplatesModal';
import { generateDocxBlob } from './lib/docxExport';
import { FolderPlus } from 'lucide-react';
import { ConfirmModal } from './components/ConfirmModal';
import { ToastContainer } from './components/ToastContainer';
import { AccountModal } from './components/AccountModal';
import { DiagnosticModal } from './components/DiagnosticModal';
import { FeynmanModal } from './components/FeynmanModal';
import { AppearanceModal } from './components/AppearanceModal';
import { TutorialOverlay } from './components/TutorialOverlay';
import { AuthWelcomeModal } from './components/AuthWelcomeModal';
import { UsernameOnboardingModal } from './components/UsernameOnboardingModal';
import { NotificationsBell } from './components/NotificationsBell';
import { FriendsAndSharesModal } from './components/FriendsAndSharesModal';
import { ShareDocumentModal } from './components/ShareDocumentModal';
import { ShareFolderModal } from './components/ShareFolderModal';
import { ShareWorkModal } from './components/writer/ShareWorkModal';
import { FeedbackModal } from './components/FeedbackModal';
import { BackupCenterModal } from './components/BackupCenterModal';
import {
  extractFolderShareTokenFromSearch,
  fetchIncomingFolderShares,
  fetchSharedFoldersWithMe,
  redeemFolderShareLink,
  removeFolderShare,
  updateFolderShareStatusOrRole,
} from './lib/folderSharing';
import {
  moveToTrash,
  recordEntityVersion,
} from './lib/backupEngine';
import {
  acceptCollaborativeWork,
  acceptDocumentCopy,
  acceptWorkCopy,
  extractShareTokenFromSearch,
  extractWorkShareTokenFromSearch,
  fetchFriendships,
  fetchIncomingShares,
  fetchIncomingWorkShares,
  fetchNotesForDocument,
  fetchSharedDocumentsWithMe,
  fetchSharedWorksWithMe,
  redeemShareLink,
  redeemWorkShareLink,
  removeFriendship,
  resolveEmailForLogin,
  respondFriendRequest,
  sendFriendRequest,
  subscribeToDocumentCollaboration,
  subscribeToSocialNotifications,
  updateMyUsername,
  updateShareStatusOrRole,
  updateWorkShareStatusOrRole,
} from './lib/collaboration';

const DEFAULT_DIAGNOSTIC_DATA: DiagnosticData = {
  isActive: false,
  criterion: 'balanced',
  samples: [],
};

interface PendingConfirm {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
}

interface WorkspaceShellProps {
  currentModule: AppModule;
  setCurrentModule: (m: AppModule) => void;
  folders: FolderRecord[];
  sharedFolders?: FolderRecord[];
  documents: DocumentRecord[];
  sharedDocuments: DocumentRecord[];
  collaboratorsPresence: CollaboratorPresence[];
  notes: StickyNoteRecord[];
  occlusions: DocumentOcclusionRecord[];
  tasks: TaskRecord[];
  works: StudyWorkDraft[];
  sharedFolderWorks?: StudyWorkDraft[];
  studySettings: StudySettings;
  planState: PersistedPlanState;
  planResult: StudyPlanResult;
  activeDocId: string | null;
  activeBuffer: ArrayBuffer | null;
  highlightedNoteId: string | null;
  isLoadingBuffer: boolean;
  isUploading: boolean;
  user: UserProfile | null;
  syncStatus: 'local' | 'synced' | 'syncing' | 'error';
  onOpenAccountModal: () => void;
  onOpenFeedbackModal?: () => void;
  onOpenBackupCenter?: () => void;
  onOpenFriendsModal: () => void;
  onShareDocument: (doc: DocumentRecord) => void;
  onShareFolder?: (folder: FolderRecord) => void;
  onShareWork?: (work: StudyWorkDraft) => void;
  friendships?: FriendshipRecord[];
  notificationsSlot?: React.ReactNode;
  onOpenAppearanceModal: () => void;
  onToggleAudio: () => Promise<void>;
  onCreateFolder: (name: string, color: FolderColor) => Promise<void>;
  onDeleteFolder: (folder: FolderRecord) => void;
  onUploadFiles: (files: FileList, targetFolderId?: string | null) => Promise<void>;
  onOpenDocument: (docId: string, pageOverride?: number) => Promise<void>;
  onMoveDocumentToFolder: (docId: string, folderId: string | null) => Promise<void>;
  onDeleteDocument: (doc: DocumentRecord) => void;
  onChangePage: (docId: string, page: number) => Promise<void>;
  onCreateNote: (note: Omit<StickyNoteRecord, 'id' | 'createdAt'>) => Promise<void>;
  onUpdateNote: (noteId: string, patch: Partial<StickyNoteRecord>) => Promise<void>;
  onDeleteNote: (noteId: string) => Promise<void>;
  onCreateOcclusion: (
    occ: Omit<DocumentOcclusionRecord, 'id' | 'createdAt'>
  ) => Promise<void>;
  onUpdateOcclusion: (
    id: string,
    patch: Partial<DocumentOcclusionRecord>
  ) => Promise<void>;
  onDeleteOcclusion: (id: string) => Promise<void>;
  onUpdateSq3rState: (next: Sq3rDocumentState) => void;
  boardFilterDocId: string | null;
  onOpenBoardForDoc: (docId: string) => void;
  onOpenFeynman: (
    note: StickyNoteRecord,
    sourceImage?: string | null,
    sourceText?: string | null
  ) => void;
  onOpenNoteLocation: (docId: string, page: number, noteId: string) => void;
  diagnosticData: DiagnosticData;
  onToggleDiagnostic: (active: boolean) => void;
  onRecordDiagnosticSample: (sample: {
    docId: string;
    docName: string;
    fileType: DocumentType;
    page: number;
    addedSeconds: number;
  }) => void;
  onOpenDiagnosticModal: () => void;
  onStartDiagnosticInViewer: () => void;
  onUpdateSettings: (next: StudySettings) => Promise<void>;
  onSelectStrategy: (strategyId: StudyStrategyId) => Promise<void>;
  onUpdatePlanState: (patch: Partial<PersistedPlanState>) => Promise<void>;
  onUpdateDocDeadline: (docId: string, deadline: string | null) => Promise<void>;
  calibrationTour: CalibrationTourState | null;
  onStartCalibrationTour: (sequence?: StudyStrategyId[]) => void;
  onCancelCalibrationTour: () => void;
  onToggleStepCompleted: (stepId: string) => Promise<void>;
  onAddTask: (title: string, docId: string | null, folderId: string | null) => Promise<void>;
  onToggleTask: (taskId: string) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onSaveWork: (work: StudyWorkDraft) => Promise<void>;
  onCreateNewWork: (template?: AcademicTemplate | null) => Promise<StudyWorkDraft>;
  onDeleteWork: (id: string) => Promise<void>;
  onRenameWork?: (id: string, newTitle: string) => Promise<void>;
  onMoveWorkToFolder: (workId: string, folderId: string | null) => Promise<void>;
  onExportWorkToReadings: (work: StudyWorkDraft, folderId: string | null) => Promise<void>;
  activeWorkId: string | null;
  onSelectWork: (id: string | null) => void;
  onNotify: (msg: string, type?: ToastItem['type']) => void;
  sidebarOpen: boolean;
  onSetSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onOpenTutorial: () => void;
  forcePomodoroSessionKey: number;
}

const WorkspaceShell: React.FC<WorkspaceShellProps> = ({
  currentModule,
  setCurrentModule,
  folders,
  sharedFolders = [],
  documents,
  sharedDocuments,
  collaboratorsPresence,
  notes,
  occlusions,
  tasks,
  works,
  sharedFolderWorks = [],
  studySettings,
  planState,
  planResult,
  activeDocId,
  activeBuffer,
  highlightedNoteId,
  isLoadingBuffer,
  isUploading,
  user,
  syncStatus,
  onOpenAccountModal,
  onOpenFeedbackModal,
  onOpenBackupCenter,
  onOpenFriendsModal,
  onShareDocument,
  onShareFolder,
  onShareWork,
  friendships = [],
  notificationsSlot,
  onOpenAppearanceModal,
  onToggleAudio,
  onCreateFolder,
  onDeleteFolder,
  onUploadFiles,
  onOpenDocument,
  onMoveDocumentToFolder,
  onDeleteDocument,
  onChangePage,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onCreateOcclusion,
  onUpdateOcclusion,
  onDeleteOcclusion,
  onUpdateSq3rState,
  boardFilterDocId,
  onOpenBoardForDoc,
  onOpenFeynman,
  onOpenNoteLocation,
  diagnosticData,
  onToggleDiagnostic,
  onRecordDiagnosticSample,
  onOpenDiagnosticModal,
  onStartDiagnosticInViewer,
  onUpdateSettings,
  onSelectStrategy,
  onUpdatePlanState,
  onUpdateDocDeadline,
  calibrationTour,
  onStartCalibrationTour,
  onCancelCalibrationTour,
  onToggleStepCompleted,
  onAddTask,
  onToggleTask,
  onDeleteTask,
  onSaveWork,
  onCreateNewWork,
  onDeleteWork,
  onRenameWork,
  onMoveWorkToFolder,
  onExportWorkToReadings,
  activeWorkId,
  onSelectWork,
  onNotify,
  sidebarOpen,
  onSetSidebarOpen,
  onOpenTutorial,
  forcePomodoroSessionKey,
}) => {
  const { startRouteStep, activeRouteStep } = useTimer();

  const [writerTemplatesModalOpen, setWriterTemplatesModalOpen] = useState<boolean>(false);
  const [writerImportModalOpen, setWriterImportModalOpen] = useState<boolean>(false);
  const [exportFolderModalOpen, setExportFolderModalOpen] = useState<boolean>(false);
  const [workForExport, setWorkForExport] = useState<StudyWorkDraft | null>(null);
  const [selectedExportFolderId, setSelectedExportFolderId] = useState<string | null>(null);

  const activeDoc = useMemo(
    () =>
      documents.find((d) => d.id === activeDocId) ||
      sharedDocuments.find((d) => d.id === activeDocId) ||
      null,
    [documents, sharedDocuments, activeDocId]
  );

  const handleStartRouteStepInViewer = useCallback(
    async (step: RouteStep, nextStep: RouteStep | null) => {
      const targetDocId = step.segments?.[0]?.docId || step.docId;
      const targetStartPage = step.segments?.[0]?.startPage || step.startPage || 1;
      if (targetDocId) {
        await onOpenDocument(targetDocId, targetStartPage);
        setCurrentModule('docs');
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          onSetSidebarOpen(false);
        }
      }
      startRouteStep(step, nextStep);
      onNotify(
        `Iniciando bloque: ${step.docName} (Págs. ${targetStartPage}–${step.endPage || targetStartPage})`,
        'info'
      );
    },
    [onOpenDocument, setCurrentModule, startRouteStep, onNotify]
  );

  const syncStatusLabel = user
    ? syncStatus === 'syncing'
      ? 'Sincronizando...'
      : syncStatus === 'error'
        ? 'Error de nube'
        : 'Nube activa'
    : 'Modo Local';

  const layoutStyle = studySettings.appearance?.layoutStyle || 'islands';
return (
    <div className="h-[100dvh] flex overflow-hidden bg-slate-950 text-slate-100 relative">
      {(currentModule === 'docs' || currentModule === 'writer') && (
        <>
          {sidebarOpen && (
            <div
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px] z-40 lg:hidden"
              onClick={() => onSetSidebarOpen(false)}
            />
          )}
          <div
            className={
              sidebarOpen
                ? 'fixed inset-y-0 left-0 z-50 w-80 sm:w-[21rem] max-w-[88vw] shadow-2xl lg:static lg:z-auto lg:w-72 xl:w-80 2xl:w-96 lg:shadow-none flex-shrink-0 h-full transition-all duration-200'
                : 'hidden lg:block lg:w-0 lg:overflow-hidden flex-shrink-0 h-full transition-all duration-200'
            }
          >
            {currentModule === 'docs' ? (
              <DocumentSidebar
                folders={folders}
                sharedFolders={sharedFolders}
                documents={documents}
                sharedDocuments={sharedDocuments}
                activeDocId={activeDocId}
                speedMinPerPage={studySettings.speedMinPerPage}
                isUploading={isUploading}
                syncStatusLabel={syncStatusLabel}
                planResult={planResult}
                activeRouteStepId={activeRouteStep?.id || null}
                onCreateFolder={onCreateFolder}
                onDeleteFolder={onDeleteFolder}
                onShareFolder={user ? onShareFolder : undefined}
                onUploadFiles={onUploadFiles}
                onOpenDocument={(id) => {
                  void onOpenDocument(id);
                  if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                    onSetSidebarOpen(false);
                  }
                }}
                onMoveDocumentToFolder={onMoveDocumentToFolder}
                onDeleteDocument={onDeleteDocument}
                onShareDocument={user ? onShareDocument : undefined}
                onStartRouteStep={(step, next) =>
                  void handleStartRouteStepInViewer(step, next)
                }
                onToggleStepCompleted={onToggleStepCompleted}
                onOpenPlannerTab={() => setCurrentModule('pomodoro')}
                onCloseDrawer={() => onSetSidebarOpen(false)}
                user={user}
                onOpenAccountModal={onOpenAccountModal}
              />
            ) : (
              <WorksSidebar
                works={works}
                folders={folders}
                sharedFolders={sharedFolders}
                sharedWorks={sharedFolderWorks}
                activeWorkId={activeWorkId}
                onSelectWork={(id) => {
                  onSelectWork(id);
                  if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                    onSetSidebarOpen(false);
                  }
                }}
                onCreateNewWork={() => {
                  void onCreateNewWork();
                }}
                onDeleteWork={onDeleteWork}
                onRenameWork={onRenameWork}
                onShareWork={onShareWork}
                onShareFolder={user ? onShareFolder : undefined}
                onCreateFolder={onCreateFolder}
                onDeleteFolder={onDeleteFolder}
                onMoveWorkToFolder={onMoveWorkToFolder}
                onOpenBackupCenter={onOpenBackupCenter}
                onCloseDrawer={() => onSetSidebarOpen(false)}
                onOpenTemplates={() => {
                  onSelectWork(null);
                }}
                onOpenImportModal={() => {
                  setWriterImportModalOpen(true);
                }}
                onExportToReadings={(w) => {
                  onSelectWork(w.id);
                  setWorkForExport(w);
                  setSelectedExportFolderId(null);
                  setExportFolderModalOpen(true);
                }}
                user={user}
                onOpenAccountModal={onOpenAccountModal}
                syncStatusLabel={syncStatusLabel}
              />
            )}
          </div>
        </>
      )}

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden relative sf-env-canvas">
        <Navbar
          currentModule={currentModule}
          onSwitchModule={setCurrentModule}
          settings={studySettings}
          onSelectStrategy={onSelectStrategy}
          onOpenDiagnosticModal={onOpenDiagnosticModal}
          onToggleAudio={() => void onToggleAudio()}
          user={user}
          syncStatus={syncStatus}
          onOpenAccountModal={onOpenAccountModal}
          onOpenFriendsModal={onOpenFriendsModal}
          onOpenAppearanceModal={onOpenAppearanceModal}
          onOpenTutorial={onOpenTutorial}
          onOpenFeedbackModal={onOpenFeedbackModal}
          onOpenBackupCenter={onOpenBackupCenter}
          notificationsSlot={notificationsSlot}
          hideBrandOnDesktop={(currentModule === 'docs' || currentModule === 'writer') && sidebarOpen}
          layoutStyle={layoutStyle}
          showOpenSidebarButton={(currentModule === 'docs' || currentModule === 'writer') && !sidebarOpen}
          onOpenSidebar={() => onSetSidebarOpen(true)}
        />

        <main className="flex-1 overflow-hidden relative">
          {currentModule === 'docs' && (
            <div className="h-full flex overflow-hidden relative">
              <DocumentViewer
                activeDoc={activeDoc}
                documentBuffer={activeBuffer}
                isLoadingBuffer={isLoadingBuffer}
                notes={notes}
                occlusions={occlusions}
                studySettings={studySettings}
                planResult={planResult}
                diagnosticData={diagnosticData}
                sq3rState={
                  activeDoc && planState.sq3rStates
                    ? planState.sq3rStates[activeDoc.id] || null
                    : null
                }
                highlightedNoteId={highlightedNoteId}
                onChangePage={(docId, p) => void onChangePage(docId, p)}
                onOpenDocumentAtPage={(docId, p) => void onOpenDocument(docId, p)}
                onStartRouteStep={(step, next) =>
                  void handleStartRouteStepInViewer(step, next)
                }
                onToggleDiagnostic={onToggleDiagnostic}
                onRecordDiagnosticSample={onRecordDiagnosticSample}
                onOpenDiagnosticModal={onOpenDiagnosticModal}
                onCreateNote={onCreateNote}
                onUpdateNote={onUpdateNote}
                onDeleteNote={onDeleteNote}
                onCreateOcclusion={onCreateOcclusion}
                onUpdateOcclusion={onUpdateOcclusion}
                onDeleteOcclusion={onDeleteOcclusion}
                onUpdateSq3rState={onUpdateSq3rState}
                onOpenBoardForDoc={onOpenBoardForDoc}
                onOpenFeynman={onOpenFeynman}
                onNotify={onNotify}
                sidebarOpen={sidebarOpen}
                onToggleSidebar={() => onSetSidebarOpen((v) => !v)}
                currentUserId={user?.id || null}
                currentUsername={user?.username || null}
                collaboratorsPresence={collaboratorsPresence}
                onShareDocument={user ? onShareDocument : undefined}
                layoutStyle={layoutStyle}
              />
            </div>
          )}

          {currentModule === 'writer' && (
            <div
              className={`h-full overflow-hidden ${
                layoutStyle === 'islands' ? 'pt-12 sm:pt-14' : ''
              }`}
            >
              <StudyWriter
                works={[
                  ...works,
                  ...sharedFolderWorks.filter((sw) => !works.some((w) => w.id === sw.id)),
                ]}
                activeWorkId={activeWorkId}
                onSelectWork={onSelectWork}
                notes={notes}
                documents={documents}
                folders={[
                  ...folders,
                  ...sharedFolders.filter((sf) => !folders.some((f) => f.id === sf.id)),
                ]}
                onCreateFolder={onCreateFolder}
                onDeleteFolder={onDeleteFolder}
                onMoveWorkToFolder={onMoveWorkToFolder}
                onSaveWork={onSaveWork}
                onCreateNewWork={onCreateNewWork}
                onDeleteWork={onDeleteWork}
                onRenameWork={onRenameWork}
                onShareWork={onShareWork}
                onExportWorkToReadings={onExportWorkToReadings}
                onNotify={onNotify}
                templatesOpen={writerTemplatesModalOpen}
                onSetTemplatesOpen={setWriterTemplatesModalOpen}
                importModalOpen={writerImportModalOpen}
                onSetImportModalOpen={setWriterImportModalOpen}
                exportFolderModalOpen={exportFolderModalOpen}
                onSetExportFolderModalOpen={setExportFolderModalOpen}
                layoutStyle={layoutStyle}
                currentUser={
                  user
                    ? {
                        id: user.id,
                        name: user.fullName || user.email || 'Estudiante',
                        username: user.username || null,
                      }
                    : null
                }
                userProfile={user}
                friendships={friendships}
                onOpenFriendsModal={onOpenFriendsModal}
                onOpenAccountModal={onOpenAccountModal}
              />
            </div>
          )}

        {currentModule === 'pomodoro' && (
          <div
            className={`h-full overflow-hidden ${
              layoutStyle === 'islands' ? 'pt-14 sm:pt-16' : ''
            }`}
          >
            <PomodoroAndPlanner
              folders={folders}
              documents={documents}
              tasks={tasks}
              settings={studySettings}
              planState={planState}
              planResult={planResult}
              diagnosticData={diagnosticData}
              calibrationTour={calibrationTour}
              onStartDiagnosticInViewer={onStartDiagnosticInViewer}
              onOpenDiagnosticModal={onOpenDiagnosticModal}
              onUpdateSettings={onUpdateSettings}
              onSelectStrategy={onSelectStrategy}
              onUpdatePlanState={onUpdatePlanState}
              onUpdateDocDeadline={onUpdateDocDeadline}
              onStartCalibrationTour={onStartCalibrationTour}
              onCancelCalibrationTour={onCancelCalibrationTour}
              onStartRouteStepInViewer={(step, next) =>
                void handleStartRouteStepInViewer(step, next)
              }
              onToggleStepCompleted={onToggleStepCompleted}
              onAddTask={onAddTask}
              onToggleTask={onToggleTask}
              onDeleteTask={onDeleteTask}
              onNotify={onNotify}
              forceSessionKey={forcePomodoroSessionKey}
            />
          </div>
        )}

        {currentModule === 'board' && (
          <div
            className={`h-full overflow-hidden ${
              layoutStyle === 'islands' ? 'pt-14 sm:pt-16' : ''
            }`}
          >
            <KanbanBoard
              folders={folders}
              documents={documents}
              notes={notes}
              occlusions={occlusions}
              defaultNoteFormat={studySettings.defaultNoteFormat || 'standard'}
              initialDocFilter={boardFilterDocId}
              onCreateNote={onCreateNote}
              onUpdateNote={onUpdateNote}
              onDeleteNote={onDeleteNote}
              onUpdateOcclusion={onUpdateOcclusion}
              onOpenNoteLocation={onOpenNoteLocation}
              onOpenFeynman={(note) => onOpenFeynman(note)}
              onNotify={onNotify}
            />
          </div>
        )}
        </main>
      </div>

      {/* Modal para elegir carpeta al exportar a lecturas desde el sidebar o barra */}
      {exportFolderModalOpen && workForExport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-indigo-500/30 p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <FolderPlus className="w-5 h-5 text-indigo-400" />
              <span>Guardar en Material y Visor</span>
            </h3>
            <p className="text-xs text-slate-300">
              ¿En qué carpeta de tu biblioteca deseas archivar este trabajo exportado?
            </p>
            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              <label
                onClick={() => setSelectedExportFolderId(null)}
                className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-all ${
                  selectedExportFolderId === null
                    ? 'bg-indigo-600/25 border-indigo-500 text-white'
                    : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="targetFolderShell"
                  checked={selectedExportFolderId === null}
                  onChange={() => setSelectedExportFolderId(null)}
                  className="hidden"
                />
                <span className="text-xs font-medium">Sin carpeta (Raíz de Documentos)</span>
              </label>
              {folders.map((f) => (
                <label
                  key={f.id}
                  onClick={() => setSelectedExportFolderId(f.id)}
                  className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-all ${
                    selectedExportFolderId === f.id
                      ? 'bg-indigo-600/25 border-indigo-500 text-white'
                      : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="targetFolderShell"
                    checked={selectedExportFolderId === f.id}
                    onChange={() => setSelectedExportFolderId(f.id)}
                    className="hidden"
                  />
                  <span className="text-xs font-medium">{f.name}</span>
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setExportFolderModalOpen(false)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = workForExport;
                  setExportFolderModalOpen(false);
                  await onExportWorkToReadings(target, selectedExportFolderId);
                  onNotify(`"${target.title}" exportado a Material y Visor`, 'success');
                }}
                className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-md shadow-indigo-600/30 transition-colors"
              >
                Confirmar y Exportar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const SETTINGS_LS_PREFIX = 'sf_study_settings_v1';

function readCachedStudySettings(userId?: string | null): StudySettings | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      (userId && window.localStorage.getItem(`${SETTINGS_LS_PREFIX}_${userId}`)) ||
      window.localStorage.getItem(SETTINGS_LS_PREFIX);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StudySettings>;
    return {
      ...DEFAULT_STUDY_SETTINGS,
      ...parsed,
      appearance: resolveAppearance(parsed.appearance),
    };
  } catch {
    return null;
  }
}

function writeCachedStudySettings(settings: StudySettings, userId?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const json = JSON.stringify(settings);
    window.localStorage.setItem(SETTINGS_LS_PREFIX, json);
    if (userId) {
      window.localStorage.setItem(`${SETTINGS_LS_PREFIX}_${userId}`, json);
    }
  } catch {
    // Ignorar si quota localStorage excedida
  }
}

function clearCachedStudySettings(): void {
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(SETTINGS_LS_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // Ignorar
  }
}

const WORK_FOLDER_CACHE_KEY = 'sf_work_folder_map';

function readWorkFolderCache(): Record<string, string | null> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(WORK_FOLDER_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeWorkFolderCache(workId: string, folderId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const current = readWorkFolderCache();
    if (folderId) {
      current[workId] = folderId;
    } else {
      delete current[workId];
    }
    window.localStorage.setItem(WORK_FOLDER_CACHE_KEY, JSON.stringify(current));
  } catch {
    // Ignorar errores de cuota de almacenamiento
  }
}

export const App: React.FC = () => {
  const initialRoute = useMemo(
    () =>
      typeof window !== 'undefined'
        ? parseRouteFromLocation(window.location.pathname)
        : { module: 'docs' as AppModule, workId: null },
    []
  );
  const [currentModule, setCurrentModule] = useState<AppModule>(initialRoute.module);
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [notes, setNotes] = useState<StickyNoteRecord[]>([]);
  const [occlusions, setOcclusions] = useState<DocumentOcclusionRecord[]>([]);
  const [boardFilterDocId, setBoardFilterDocId] = useState<string | null>(null);
  const [feynmanTarget, setFeynmanTarget] = useState<{
    note: StickyNoteRecord;
    sourceImage: string | null;
    sourceText: string | null;
  } | null>(null);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [works, setWorks] = useState<StudyWorkDraft[]>([]);
  const [activeWorkId, setActiveWorkId] = useState<string | null>(initialRoute.workId);
  const isPopstateNavRef = useRef<boolean>(false);

  // Sincronizar URL del navegador por cada zona (/material, /redaccion, /pomodoro, /pizarra)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isPopstateNavRef.current) {
      isPopstateNavRef.current = false;
      return;
    }
    const targetPath = buildRoutePath(currentModule, currentModule === 'writer' ? activeWorkId : null);
    if (window.location.pathname !== targetPath) {
      const search = window.location.search || '';
      if (window.location.pathname === '/' && currentModule === 'docs') {
        window.history.replaceState({}, '', `${targetPath}${search}`);
      } else {
        window.history.pushState({}, '', `${targetPath}${search}`);
      }
    }
  }, [currentModule, activeWorkId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const parsed = parseRouteFromLocation(window.location.pathname);
      isPopstateNavRef.current = true;
      setCurrentModule(parsed.module);
      setActiveWorkId(parsed.workId);
    };
    window.addEventListener('popstate', onPopState);
return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const [studySettings, setStudySettings] = useState<StudySettings>(
    () => readCachedStudySettings() || DEFAULT_STUDY_SETTINGS
  );
  const studySettingsRef = useRef<StudySettings>(studySettings);
  studySettingsRef.current = studySettings;
  const [planState, setPlanState] = useState<PersistedPlanState>({
    deadline: getDefaultDeadlineLocalString(2),
    selectedDocIds: [],
    orderedDocIds: [],
    completedStepIds: [],
  });
  const [overdueStepAdjustments, setOverdueStepAdjustments] = useState<
    Record<string, { reachedPage: number }>
  >({});
  const [calibrationSurveyTelemetry, setCalibrationSurveyTelemetry] =
    useState<StudyBlockTelemetry | null>(null);
  const sessionStartSnapshotRef = useRef<{
    pagesByDoc: Record<string, number>;
    notesCount: number;
    occlusionsCount: number;
  }>({
    pagesByDoc: {},
    notesCount: 0,
    occlusionsCount: 0,
  });

  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [activeBuffer, setActiveBuffer] = useState<ArrayBuffer | null>(null);
  const [highlightedNoteId, setHighlightedNoteId] = useState<string | null>(null);
  const [isLoadingBuffer, setIsLoadingBuffer] = useState<boolean>(false);
  const [isUploading, setIsUploading] = useState<boolean>(false);

  const [user, setUser] = useState<UserProfile | null>(null);
  const [profileLoadedFromCloud, setProfileLoadedFromCloud] = useState<boolean>(false);
  const [usernamePromptDismissed, setUsernamePromptDismissed] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<'local' | 'synced' | 'syncing' | 'error'>(
    'local'
  );
  const [sharedDocuments, setSharedDocuments] = useState<DocumentRecord[]>([]);
  const [sharedFolders, setSharedFolders] = useState<FolderRecord[]>([]);
  const [sharedFolderWorks, setSharedFolderWorks] = useState<StudyWorkDraft[]>([]);
  const [friendships, setFriendships] = useState<FriendshipRecord[]>([]);
  const [incomingShares, setIncomingShares] = useState<DocumentShareRecord[]>([]);
  const [incomingWorkShares, setIncomingWorkShares] = useState<WorkShareRecord[]>([]);
  const [incomingFolderShares, setIncomingFolderShares] = useState<import('./types/studyflow').FolderShareRecord[]>([]);
  const [collaboratorsPresence, setCollaboratorsPresence] = useState<
    CollaboratorPresence[]
  >([]);
  const [friendsModalOpen, setFriendsModalOpen] = useState<boolean>(false);
  const [shareDocTarget, setShareDocTarget] = useState<DocumentRecord | null>(null);
  const [shareFolderTarget, setShareFolderTarget] = useState<FolderRecord | null>(null);
  const [shareWorkTarget, setShareWorkTarget] = useState<StudyWorkDraft | null>(null);
  const [shareWorkModalOpen, setShareWorkModalOpen] = useState<boolean>(false);
  const [backupCenterOpen, setBackupCenterOpen] = useState<boolean>(false);
  const [backupEntityFilter, setBackupEntityFilter] = useState<{
    type: import('./types/studyflow').BackupEntityType;
    id: string;
    title?: string;
  } | null>(null);
  const collabHandleRef = useRef<{
    updatePage: (page: number) => void;
    unsubscribe: () => void;
  } | null>(null);
  const [accountModalOpen, setAccountModalOpen] = useState<boolean>(false);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState<boolean>(false);
  const [diagnosticModalOpen, setDiagnosticModalOpen] = useState<boolean>(false);
  const [appearanceModalOpen, setAppearanceModalOpen] = useState<boolean>(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [authWelcomeOpen, setAuthWelcomeOpen] = useState<boolean>(false);
  const [tutorialOpen, setTutorialOpen] = useState<boolean>(false);
  const [forcePomodoroSessionKey, setForcePomodoroSessionKey] = useState<number>(0);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const handleDismissAuthWelcome = useCallback(async () => {
    setAuthWelcomeOpen(false);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('sf_auth_welcome_dismissed', '1');
    }
    void setSetting('authWelcomeDismissed', true);

    // If tutorial hasn't been shown yet, seamlessly start the express tutorial
    const tutorialDismissedLocal =
      typeof window !== 'undefined' &&
      window.localStorage.getItem('sf_tutorial_dismissed') === '1';
    const tutorialDismissedDb = await getSetting<boolean>('tutorialDismissed');
    if (!tutorialDismissedLocal && !tutorialDismissedDb) {
      setTutorialOpen(true);
    }
  }, []);

  const handleOpenSignInFromWelcome = useCallback(() => {
    setAuthWelcomeOpen(false);
    setTutorialOpen(false);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('sf_auth_welcome_dismissed', '1');
    }
    void setSetting('authWelcomeDismissed', true);
    setAccountModalOpen(true);
  }, []);

  const handleCloseTutorial = useCallback((markCompleted: boolean) => {
    setTutorialOpen(false);
    if (markCompleted) {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('sf_tutorial_dismissed', '1');
      }
      void setSetting('tutorialDismissed', true);
    }
  }, []);

  const handleEnsureSidebarOpen = useCallback(() => {
    setSidebarOpen(true);
  }, []);

  const handleEnsurePomodoroSession = useCallback(() => {
    setForcePomodoroSessionKey((k) => k + 1);
  }, []);

  const resolvedAppearance = useMemo(
    () => resolveAppearance(studySettings.appearance),
    [studySettings.appearance]
  );

  useEffect(() => {
    applyAppearanceToDocument(resolvedAppearance);
  }, [resolvedAppearance]);

  const userRef = useRef<UserProfile | null>(null);
  userRef.current = user;

  const notify = useCallback(
    (message: string, type: ToastItem['type'] = 'info') => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev, { id, message, type }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  const cloudHydratedUserIdRef = useRef<string | null>(null);
  const pendingCloudProfileRef = useRef<UserProfile | null>(null);
  const activeDocIdRef = useRef<string | null>(null);
  activeDocIdRef.current = activeDocId;

  const hydrateFromLocal = useCallback(async () => {
    const snap = await loadLocalSnapshot();

    // Si la nube ya hidrató los datos antes de que terminara IndexedDB, NO sobrescribir estado reactivo
    if (cloudHydratedUserIdRef.current === null) {
      setFolders(snap.folders);
      setDocuments(snap.documents);
      setNotes(snap.notes);
      setOcclusions(snap.occlusions || []);
      setTasks(snap.tasks);
      if (snap.works && snap.works.length > 0) {
        const cleaned = snap.works.filter(
          (w) => !(w.title === 'Mi Primer Trabajo de Investigación' && w.wordCount === 75)
        );
        cleaned.sort(
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
        setWorks(cleaned);
        const dummy = snap.works.find(
          (w) => w.title === 'Mi Primer Trabajo de Investigación' && w.wordCount === 75
        );
        if (dummy) {
          void dbDelete('works', dummy.id).catch(() => {});
        }
      } else {
        setWorks([]);
      }

      const cachedLs = readCachedStudySettings();
      const resolvedLocalSettings: StudySettings = {
        ...snap.studySettings,
        appearance: resolveAppearance(
          snap.studySettings.appearance || cachedLs?.appearance
        ),
      };
      setStudySettings(resolvedLocalSettings);

      if (snap.planState) {
        setPlanState(snap.planState);
      } else {
        const docIds = snap.documents.map((d) => d.id);
        setPlanState({
          deadline: getDefaultDeadlineLocalString(2),
          selectedDocIds: docIds,
          orderedDocIds: docIds,
          completedStepIds: [],
        });
      }

      if (snap.documents.length > 0 && !activeDocIdRef.current) {
        const first = snap.documents[0];
        setActiveDocId(first.id);
        if (first.data) {
          setActiveBuffer(first.data);
        }
      }
    }

    const authDismissedLocal =
      typeof window !== 'undefined' &&
      window.localStorage.getItem('sf_auth_welcome_dismissed') === '1';
    const authDismissedDb = await getSetting<boolean>('authWelcomeDismissed').catch(() => null);

    const tutorialDismissedLocal =
      typeof window !== 'undefined' &&
      window.localStorage.getItem('sf_tutorial_dismissed') === '1';
    const tutorialDismissedDb = await getSetting<boolean>('tutorialDismissed').catch(() => null);

    if (!authDismissedLocal && !authDismissedDb && cloudHydratedUserIdRef.current === null) {
      setAuthWelcomeOpen(true);
      setTutorialOpen(false);
    } else if (!tutorialDismissedLocal && !tutorialDismissedDb && cloudHydratedUserIdRef.current === null) {
      setTutorialOpen(true);
    }
  }, []);

  const refreshSocialData = useCallback(async (userId: string) => {
    try {
      const [fr, sh, sDocs, wShares, sWorks, fShares, fSharedData] = await Promise.all([
        fetchFriendships(userId),
        fetchIncomingShares(userId),
        fetchSharedDocumentsWithMe(userId),
        fetchIncomingWorkShares(userId),
        fetchSharedWorksWithMe(userId),
        fetchIncomingFolderShares(userId).catch(() => []),
        fetchSharedFoldersWithMe(userId).catch(() => ({
          folders: [],
          documents: [],
          works: [],
        })),
      ]);
      setFriendships(fr);
      setIncomingShares(sh);
      setIncomingFolderShares(fShares);
      setSharedFolders(fSharedData.folders);
      setSharedFolderWorks(fSharedData.works);

      // Unir documentos compartidos individuales + documentos dentro de carpetas compartidas
      const mergedSharedDocsMap = new Map<string, DocumentRecord>();
      for (const d of sDocs) mergedSharedDocsMap.set(d.id, d);
      for (const fd of fSharedData.documents) {
        if (!mergedSharedDocsMap.has(fd.id)) {
          mergedSharedDocsMap.set(fd.id, fd);
        }
      }
      setSharedDocuments(Array.from(mergedSharedDocsMap.values()));
      setIncomingWorkShares(wShares);

      if (sWorks.length > 0) {
        const folderCache = readWorkFolderCache();
        setWorks((prevWorks) => {
          const map = new Map<string, StudyWorkDraft>();
          for (const w of prevWorks) map.set(w.id, w);
          for (const sw of sWorks) {
            const existing = map.get(sw.id);
            if (!existing || new Date(sw.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()) {
              map.set(sw.id, {
                ...existing,
                ...sw,
                folderId: existing?.folderId ?? folderCache[sw.id] ?? sw.folderId ?? null,
              });
            }
          }
          return Array.from(map.values());
        });
      }
    } catch {
      // Silenciar si aún no se aplica la migración v2 o v7 en Supabase
    }
  }, []);

  const isHydratingRef = useRef<boolean>(false);
  const hydrateFromCloud = useCallback(
    async (profile: UserProfile) => {
      if (isHydratingRef.current) {
        pendingCloudProfileRef.current = profile;
        return;
      }
      isHydratingRef.current = true;
      setSyncStatus('syncing');
      try {
        const cloud = await fetchCloudSnapshot(profile.id);
        // Marcar hidratación cloud exitosa antes de aplicar estado para bloquear cualquier carrera de hydrateFromLocal
        cloudHydratedUserIdRef.current = profile.id;

        setFolders(cloud.folders);
        setDocuments(cloud.documents);
        setNotes(cloud.notes);
        setOcclusions(cloud.occlusions || []);
        setTasks(cloud.tasks);
        setUser((prev) =>
          prev && prev.id === profile.id
            ? {
                ...prev,
                username: cloud.username || prev.username || null,
                fullName: cloud.fullName || prev.fullName,
              }
            : prev
        );
        if (cloud.username && typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(`sf_cached_username_${profile.id}`, cloud.username);
          } catch {
            // ignore storage errors
          }
        }
        setProfileLoadedFromCloud(true);

        if (cloud.documents.length > 0 && !activeDocIdRef.current) {
          const first = cloud.documents[0];
          setActiveDocId(first.id);
          if (first.data) {
            setActiveBuffer(first.data);
          }
        }

        // Sincronizar / mezclar trabajos de Redacción (study_works)
        let mergedWorks = cloud.works;
        if (cloud.worksTableAvailable) {
          const localWorks = await dbGetAll<StudyWorkDraft>('works').catch(() => []);
          const localById = new Map<string, StudyWorkDraft>();
          for (const lw of localWorks) {
            localById.set(lw.id, lw);
          }
          const folderCache = readWorkFolderCache();
          const byId = new Map<string, StudyWorkDraft>();
          for (const cw of cloud.works) {
            // Si Supabase aún no tiene la columna folder_id (migración v8 pendiente),
            // conservar la carpeta asignada localmente en IndexedDB / localStorage.
            const resolvedFolderId = cloud.worksFolderColumnAvailable
              ? cw.folderId ?? null
              : cw.folderId ?? localById.get(cw.id)?.folderId ?? folderCache[cw.id] ?? null;
            byId.set(cw.id, { ...cw, folderId: resolvedFolderId });
          }
          const toPush: StudyWorkDraft[] = [];
          for (const lw of localWorks) {
            if (lw.title === 'Mi Primer Trabajo de Investigación' && lw.wordCount === 75) {
              continue;
            }
            const existing = byId.get(lw.id);
            if (!existing) {
              byId.set(lw.id, lw);
              toPush.push(lw);
            } else if (new Date(lw.updatedAt).getTime() > new Date(existing.updatedAt).getTime()) {
              byId.set(lw.id, lw);
              toPush.push(lw);
            }
          }
          mergedWorks = Array.from(byId.values()).sort(
            (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
          );
          setWorks(mergedWorks);
          for (const w of toPush) {
            void cloudUpsertWork(profile.id, w).catch(() => {});
          }
        }

        const resolvedCloudSettings: StudySettings = {
          ...cloud.studySettings,
          appearance: resolveAppearance(cloud.studySettings.appearance),
        };
        setStudySettings(resolvedCloudSettings);
        writeCachedStudySettings(resolvedCloudSettings, profile.id);

        const docIds = cloud.documents.map((d) => d.id);
        const resolvedPlan = cloud.planState || {
          deadline: getDefaultDeadlineLocalString(2),
          selectedDocIds: docIds,
          orderedDocIds: docIds,
          completedStepIds: [],
        };
        setPlanState(resolvedPlan);

        // Guardar copia local de metadatos de forma no bloqueante
        void Promise.allSettled([
          ...cloud.folders.map((f) => dbPut('folders', f)),
          ...cloud.documents.map((d) => dbPut('documents', d)),
          ...cloud.notes.map((n) => dbPut('notes', n)),
          ...cloud.occlusions.map((o) => dbPut('occlusions', o)),
          ...cloud.tasks.map((t) => dbPut('tasks', t)),
          ...mergedWorks.map((w) => dbPut('works', w)),
          setSetting('studySettings', resolvedCloudSettings),
          setSetting('planState', resolvedPlan),
        ]);

        void refreshSocialData(profile.id);
        setSyncStatus('synced');
      } catch (err) {
        console.error('Error sincronizando con Supabase:', err);
        setSyncStatus('error');
        notify(
          formatErrorMessageEs(
            err,
            'No se pudo sincronizar con la nube; usando caché local'
          ),
          'warning'
        );
      } finally {
        isHydratingRef.current = false;
        const queued = pendingCloudProfileRef.current;
        if (queued) {
          pendingCloudProfileRef.current = null;
          if (cloudHydratedUserIdRef.current !== queued.id) {
            void hydrateFromCloud(queued);
          }
        }
      }
    },
    [notify, refreshSocialData]
  );

  // Carga inicial + listener de sesion Supabase + detección de enlace ?share=
  useEffect(() => {
    void hydrateFromLocal();

    if (typeof window !== 'undefined') {
      const shareToken = extractShareTokenFromSearch(window.location.search);
      if (shareToken) {
        window.sessionStorage.setItem('sf_pending_share_token', shareToken);
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('share');
        window.history.replaceState({}, '', cleanUrl.toString());
      }

      const workShareToken = extractWorkShareTokenFromSearch(window.location.search);
      if (workShareToken) {
        window.sessionStorage.setItem('sf_pending_work_share_token', workShareToken);
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('shareWork');
        window.history.replaceState({}, '', cleanUrl.toString());
      }

      const folderShareToken = extractFolderShareTokenFromSearch(window.location.search);
      if (folderShareToken) {
        window.sessionStorage.setItem('sf_pending_folder_share_token', folderShareToken);
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('folderShare');
        window.history.replaceState({}, '', cleanUrl.toString());
      }
    }

    if (!isSupabaseConfigured || !supabase) return;

    const buildProfileFromUser = (sUser: {
      id: string;
      email?: string | null;
      user_metadata?: Record<string, unknown>;
    }): UserProfile => {
      let cachedUsername: string | null = null;
      if (typeof window !== 'undefined') {
        try {
          cachedUsername = window.localStorage.getItem(`sf_cached_username_${sUser.id}`);
        } catch {
          cachedUsername = null;
        }
      }
      return {
        id: sUser.id,
        email: sUser.email || '',
        fullName:
          (sUser.user_metadata?.full_name as string | undefined) ||
          sUser.email?.split('@')[0] ||
          'Estudiante',
        username:
          (sUser.user_metadata?.username as string | undefined) || cachedUsername || null,
      };
    };

    const mergeAuthProfile = (profile: UserProfile) => {
      setUser((prev) =>
        prev && prev.id === profile.id
          ? {
              ...profile,
              username: profile.username || prev.username || null,
              fullName: prev.fullName || profile.fullName,
            }
          : profile
      );
    };

    void supabase.auth.getSession().then(({ data }) => {
      const sUser = data.session?.user;
      if (sUser) {
        const profile = buildProfileFromUser(sUser);
        mergeAuthProfile(profile);
        setAuthWelcomeOpen(false);
        // Aplicar de inmediato la apariencia en cache asociada a este usuario mientras llega la nube
        const lsCached = readCachedStudySettings(profile.id);
        if (lsCached) {
          setStudySettings(lsCached);
        }
        void hydrateFromCloud(profile);
      } else if (
        typeof window !== 'undefined' &&
        (window.sessionStorage.getItem('sf_pending_share_token') ||
          window.sessionStorage.getItem('sf_pending_work_share_token') ||
          window.sessionStorage.getItem('sf_pending_folder_share_token'))
      ) {
        setAuthWelcomeOpen(false);
        setAccountModalOpen(true);
        notify('Inicia sesión o regístrate para abrir el enlace compartido', 'info');
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      const sUser = session?.user;
      if (sUser) {
        const profile = buildProfileFromUser(sUser);
        mergeAuthProfile(profile);
        setAuthWelcomeOpen(false);
        const alreadyHydratedSameUser = cloudHydratedUserIdRef.current === profile.id;
        if (!alreadyHydratedSameUser || event === 'SIGNED_IN') {
          void hydrateFromCloud(profile);
        }
      } else {
        cloudHydratedUserIdRef.current = null;
        setUser(null);
        setProfileLoadedFromCloud(false);
        setSharedDocuments([]);
        setFriendships([]);
        setIncomingShares([]);
        setIncomingWorkShares([]);
        setCollaboratorsPresence([]);
        setSyncStatus('local');
      }
    });
return () => {
      listener.subscription.unsubscribe();
    };
  }, [hydrateFromLocal, hydrateFromCloud, notify]);

  // Suscripción silenciosa Realtime a solicitudes de amistad y documentos compartidos
  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured) return;
    return subscribeToSocialNotifications({
      userId: user.id,
      onRefreshNeeded: () => {
        void refreshSocialData(user.id);
      },
    });
  }, [user?.id, refreshSocialData]);

  const runCloudMutation = useCallback(
    async (task: (userId: string) => Promise<void>) => {
      const currentUser = userRef.current;
      if (!currentUser || !isSupabaseConfigured) return;
      setSyncStatus('syncing');
      try {
        await task(currentUser.id);
        setSyncStatus('synced');
      } catch (err) {
        console.error('Error en mutación cloud:', err);
        setSyncStatus('error');
      }
    },
    []
  );

  const handleOpenDocument = useCallback(
    async (docId: string, pageOverride?: number) => {
      const sameDocAlreadyLoaded = docId === activeDocId && Boolean(activeBuffer);
      setActiveDocId(docId);
      if (!sameDocAlreadyLoaded) {
        setIsLoadingBuffer(true);
      }

      try {
        const stored = await dbGet<DocumentRecord>('documents', docId).catch(() => undefined);
        const sharedMeta = sharedDocuments.find((d) => d.id === docId);
        const ownMeta = documents.find((d) => d.id === docId);
        const meta = ownMeta || sharedMeta || stored;
        const isSharedDoc = Boolean(sharedMeta && !ownMeta);

        if (pageOverride && meta) {
          const clampedPage = Math.min(
            Math.max(1, pageOverride),
            Math.max(1, meta.pageCount)
          );
          if (meta.currentPage !== clampedPage) {
            if (isSharedDoc) {
              setSharedDocuments((prev) =>
                prev.map((d) => (d.id === docId ? { ...d, currentPage: clampedPage } : d))
              );
            } else {
              const updated: DocumentRecord = {
                ...(stored || meta),
                currentPage: clampedPage,
              };
              setDocuments((prev) =>
                prev.map((d) => (d.id === docId ? { ...d, currentPage: clampedPage } : d))
              );
              void dbPut('documents', updated).catch(() => {});
              void runCloudMutation((uid) => cloudUpsertDocument(uid, updated));
            }
          }
        }

        if (isSharedDoc && userRef.current) {
          const docNotes = await fetchNotesForDocument(docId);
          setNotes((prev) => {
            const others = prev.filter((n) => n.docId !== docId);
            return [...others, ...docNotes];
          });
        }

        if (!sameDocAlreadyLoaded) {
          if (stored?.data) {
            setActiveBuffer(stored.data);
          } else if (meta?.storagePath && userRef.current) {
            const downloaded = await downloadDocumentBinaryFromCloud(meta);
            setActiveBuffer(downloaded);
          } else {
            setActiveBuffer(null);
            notify(
              'El archivo binario no está en caché local en este dispositivo',
              'warning'
            );
          }
        }
      } catch (err) {
        console.error(err);
        notify('Error al abrir el documento', 'error');
      } finally {
        setIsLoadingBuffer(false);
      }
    },
    [activeDocId, activeBuffer, documents, sharedDocuments, notify, runCloudMutation]
  );

  const highlightTimerRef = useRef<number | null>(null);
  const handleOpenNoteLocation = useCallback(
    async (docId: string, page: number, noteId: string) => {
      await handleOpenDocument(docId, page);
      setCurrentModule('docs');
      setHighlightedNoteId(noteId);
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedNoteId(null);
      }, 2600);
    },
    [handleOpenDocument]
  );

  const handleChangePage = useCallback(
    async (docId: string, page: number) => {
      const isSharedDoc =
        sharedDocuments.some((d) => d.id === docId) &&
        !documents.some((d) => d.id === docId);

      if (isSharedDoc) {
        let clampedShared = page;
        setSharedDocuments((prev) =>
          prev.map((d) => {
            if (d.id !== docId) return d;
            clampedShared = Math.min(Math.max(1, page), Math.max(1, d.pageCount));
            return { ...d, currentPage: clampedShared };
          })
        );
        if (docId === activeDocId) {
          collabHandleRef.current?.updatePage(clampedShared);
        }
        return;
      }

      let updatedDoc: DocumentRecord | null = null;
      let clampedOwn = page;
      setDocuments((prev) =>
        prev.map((d) => {
          if (d.id !== docId) return d;
          clampedOwn = Math.min(Math.max(1, page), Math.max(1, d.pageCount));
          updatedDoc = { ...d, currentPage: clampedOwn };
          return updatedDoc;
        })
      );

      if (docId === activeDocId) {
        collabHandleRef.current?.updatePage(clampedOwn);
      }

      const stored = await dbGet<DocumentRecord>('documents', docId);
      if (stored) {
        const clamped = Math.min(Math.max(1, page), Math.max(1, stored.pageCount));
        const nextRec: DocumentRecord = { ...stored, currentPage: clamped };
        await dbPut('documents', nextRec);
        void runCloudMutation((uid) => cloudUpsertDocument(uid, nextRec));
      } else if (updatedDoc) {
        void runCloudMutation((uid) => cloudUpsertDocument(uid, updatedDoc!));
      }
    },
    [activeDocId, documents, sharedDocuments, runCloudMutation]
  );

  const handleUploadFiles = useCallback(
    async (files: FileList, explicitFolderId: string | null = null) => {
      setIsUploading(true);
      const targetFolderId = explicitFolderId ?? null;

      let lastCreatedId: string | null = null;
      let lastBuffer: ArrayBuffer | null = null;
      const newDocIds: string[] = [];

      try {
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          try {
            const fileType = detectDocumentType(file.name, file.type);
            const buffer = await file.arrayBuffer();
            const pageCount = await extractDocumentPageCount(fileType, buffer);

            const docId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            let storagePath: string | null = null;

            const baseDoc: DocumentRecord = {
              id: docId,
              folderId: targetFolderId,
              name: file.name,
              fileType,
              size: file.size,
              pageCount: Math.max(1, pageCount),
              currentPage: 1,
              uploadDate: new Date().toISOString(),
              storagePath: null,
              data: buffer,
            };

            if (userRef.current && isSupabaseConfigured) {
              try {
                storagePath = await uploadDocumentBinaryToCloud(
                  userRef.current.id,
                  baseDoc,
                  buffer
                );
                baseDoc.storagePath = storagePath;
              } catch (err) {
                console.warn('No se pudo subir binario a Storage, guardado local:', err);
              }
            }

            setDocuments((prev) => [...prev, baseDoc]);
            void runCloudMutation((uid) => cloudUpsertDocument(uid, baseDoc));
            void dbPut('documents', baseDoc).catch((err) =>
              console.warn('No se pudo cachear en IndexedDB:', err)
            );
            void recordEntityVersion({
              entityType: 'document',
              entity: baseDoc,
              trigger: 'auto',
              userId: userRef.current?.id,
            }).catch(() => {});

            newDocIds.push(docId);
            lastCreatedId = docId;
            lastBuffer = buffer;

            notify(
              `${file.name} (${pageCount} ${fileType === 'pptx' ? 'diapos' : 'págs'}) guardado`,
              'success'
            );
          } catch (err) {
            const msg = formatErrorMessageEs(err, `Error al leer ${file.name}`);
            notify(msg, 'warning');
          }
        }

        if (newDocIds.length > 0) {
          setPlanState((prev) => {
            const updated: PersistedPlanState = {
              ...prev,
              selectedDocIds: Array.from(new Set([...prev.selectedDocIds, ...newDocIds])),
              orderedDocIds: Array.from(new Set([...prev.orderedDocIds, ...newDocIds])),
            };
            void setSetting('planState', updated);
            void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
            return updated;
          });
        }

        if (lastCreatedId && lastBuffer) {
          setActiveDocId(lastCreatedId);
          setActiveBuffer(lastBuffer);
        }
      } finally {
        setIsUploading(false);
      }
    },
    [notify, runCloudMutation]
  );

  const handleCreateFolder = useCallback(
    async (name: string, color: FolderColor) => {
      const folder: FolderRecord = {
        id: `fld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        color,
        createdAt: new Date().toISOString(),
      };
      await dbPut('folders', folder);
      setFolders((prev) => [...prev, folder]);
      void runCloudMutation((uid) => cloudUpsertFolder(uid, folder));
      notify(`Carpeta "${name}" creada`, 'success');
    },
    [notify, runCloudMutation]
  );

  const handleDeleteFolder = useCallback(
    (folder: FolderRecord) => {
      setPendingConfirm({
        title: 'Eliminar Carpeta',
        message: `¿Deseas eliminar la carpeta "${folder.name}"? Los documentos adentro pasarán a "Sin carpeta" sin borrarse.`,
        confirmLabel: 'Eliminar',
        danger: true,
        onConfirm: async () => {
          void moveToTrash({
            entityType: 'folder',
            entityId: folder.id,
            title: folder.name,
            payload: folder as unknown as Record<string, unknown>,
            userId: userRef.current?.id,
          }).catch(() => {});
          await dbDelete('folders', folder.id);
          setFolders((prev) => prev.filter((f) => f.id !== folder.id));

          const affected = documents.filter((d) => d.folderId === folder.id);
          for (const doc of affected) {
            const stored = await dbGet<DocumentRecord>('documents', doc.id);
            const updated: DocumentRecord = { ...(stored || doc), folderId: null };
            await dbPut('documents', updated);
            void runCloudMutation((uid) => cloudUpsertDocument(uid, updated));
          }
          setDocuments((prev) =>
            prev.map((d) => (d.folderId === folder.id ? { ...d, folderId: null } : d))
          );

          const affectedWorks = works.filter((w) => w.folderId === folder.id);
          for (const work of affectedWorks) {
            const storedWork = await dbGet<StudyWorkDraft>('works', work.id);
            const updatedWork: StudyWorkDraft = {
              ...(storedWork || work),
              folderId: null,
              updatedAt: new Date().toISOString(),
            };
            writeWorkFolderCache(work.id, null);
            await dbPut('works', updatedWork);
            if (!(updatedWork.isShared && updatedWork.sharedRole === 'viewer')) {
              void runCloudMutation((uid) => cloudUpsertWork(uid, updatedWork));
            }
          }
          setWorks((prev) =>
            prev.map((w) => (w.folderId === folder.id ? { ...w, folderId: null } : w))
          );

          void runCloudMutation((uid) => cloudDeleteFolder(uid, folder.id));
          notify('Carpeta eliminada', 'info');
        },
      });
    },
    [documents, works, notify, runCloudMutation]
  );

  const handleMoveDocumentToFolder = useCallback(
    async (docId: string, folderId: string | null) => {
      const stored = await dbGet<DocumentRecord>('documents', docId);
      const docMeta = documents.find((d) => d.id === docId);
      const base = stored || docMeta;
      if (!base) return;

      const updated: DocumentRecord = { ...base, folderId };
      await dbPut('documents', updated);
      setDocuments((prev) =>
        prev.map((d) => (d.id === docId ? { ...d, folderId } : d))
      );
      void runCloudMutation((uid) => cloudUpsertDocument(uid, updated));
      notify('Documento reubicado', 'success');
    },
    [documents, notify, runCloudMutation]
  );

  const handleDeleteDocument = useCallback(
    (doc: DocumentRecord) => {
      setPendingConfirm({
        title: 'Eliminar Documento',
        message: `¿Deseas eliminar permanentemente "${doc.name}" y todas sus notas asociadas? Esta acción no se puede deshacer.`,
        confirmLabel: 'Eliminar',
        danger: true,
        onConfirm: async () => {
          const { data: _docBytes, ...docMetaOnly } = doc;
          void recordEntityVersion({
            entityType: 'document',
            entity: doc,
            trigger: 'pre_delete',
            userId: userRef.current?.id,
          }).catch(() => {});
          void moveToTrash({
            entityType: 'document',
            entityId: doc.id,
            title: doc.name,
            payload: docMetaOnly as unknown as Record<string, unknown>,
            rawSize: doc.size,
            userId: userRef.current?.id,
          }).catch(() => {});
          await dbDelete('documents', doc.id);
          const docNotes = notes.filter((n) => n.docId === doc.id);
          for (const n of docNotes) {
            await dbDelete('notes', n.id);
          }

          setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
          setNotes((prev) => prev.filter((n) => n.docId !== doc.id));
          setPlanState((prev) => {
            const updated: PersistedPlanState = {
              ...prev,
              selectedDocIds: prev.selectedDocIds.filter((id) => id !== doc.id),
              orderedDocIds: prev.orderedDocIds.filter((id) => id !== doc.id),
              diagnostic: prev.diagnostic
                ? {
                  ...prev.diagnostic,
                  samples: prev.diagnostic.samples.filter(
                    (s) => s.docId !== doc.id
                  ),
                }
                : undefined,
            };
            void setSetting('planState', updated);
            void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
            return updated;
          });

          if (activeDocId === doc.id) {
            setActiveDocId(null);
            setActiveBuffer(null);
          }

          void runCloudMutation((uid) => cloudDeleteDocument(uid, doc));
          notify('Documento eliminado', 'info');
        },
      });
    },
    [notes, activeDocId, notify, runCloudMutation]
  );

  const handleCreateNote = useCallback(
    async (input: Omit<StickyNoteRecord, 'id' | 'createdAt'>) => {
      const note: StickyNoteRecord = {
        ...input,
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
      };
      await dbPut('notes', note);
      setNotes((prev) => [...prev, note]);
      void runCloudMutation((uid) => cloudUpsertNote(uid, note));
    },
    [runCloudMutation]
  );

  const handleUpdateNote = useCallback(
    async (noteId: string, patch: Partial<StickyNoteRecord>) => {
      let nextNote: StickyNoteRecord | null = null;
      setNotes((prev) =>
        prev.map((n) => {
          if (n.id !== noteId) return n;
          nextNote = { ...n, ...patch };
          return nextNote;
        })
      );
      const existing = await dbGet<StickyNoteRecord>('notes', noteId);
      const merged = nextNote || (existing ? { ...existing, ...patch } : null);
      if (merged) {
        await dbPut('notes', merged);
        void runCloudMutation((uid) => cloudUpsertNote(uid, merged));
      }
    },
    [runCloudMutation]
  );

  const handleDeleteNote = useCallback(
    async (noteId: string) => {
      const existingNote = notes.find((n) => n.id === noteId);
      if (existingNote) {
        void moveToTrash({
          entityType: 'note',
          entityId: noteId,
          title: (existingNote.content || '').slice(0, 60) || 'Nota',
          payload: existingNote as unknown as Record<string, unknown>,
          userId: userRef.current?.id,
        }).catch(() => {});
      }
      await dbDelete('notes', noteId);
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
      void runCloudMutation((uid) => cloudDeleteNote(uid, noteId));
      notify('Nota movida a papelera', 'info');
    },
    [notes, notify, runCloudMutation]
  );

  const handleCreateOcclusion = useCallback(
    async (occ: Omit<DocumentOcclusionRecord, 'id' | 'createdAt'>) => {
      const record: DocumentOcclusionRecord = {
        ...occ,
        id: `occ_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        userId: user?.id,
      };
      setOcclusions((prev) => [...prev, record]);
      await dbPut('occlusions', record);
      void runCloudMutation((uid) => cloudUpsertOcclusion(uid, record));
    },
    [user?.id, runCloudMutation]
  );

  const handleUpdateOcclusion = useCallback(
    async (occlusionId: string, patch: Partial<DocumentOcclusionRecord>) => {
      let nextOcc: DocumentOcclusionRecord | null = null;
      setOcclusions((prev) =>
        prev.map((o) => {
          if (o.id !== occlusionId) return o;
          nextOcc = { ...o, ...patch };
          return nextOcc;
        })
      );
      const existing = await dbGet<DocumentOcclusionRecord>('occlusions', occlusionId);
      const merged = nextOcc || (existing ? { ...existing, ...patch } : null);
      if (merged) {
        await dbPut('occlusions', merged);
        void runCloudMutation((uid) => cloudUpsertOcclusion(uid, merged));
      }
    },
    [runCloudMutation]
  );

  const handleDeleteOcclusion = useCallback(
    async (occlusionId: string) => {
      await dbDelete('occlusions', occlusionId);
      setOcclusions((prev) => prev.filter((o) => o.id !== occlusionId));
      void runCloudMutation((uid) => cloudDeleteOcclusion(uid, occlusionId));
    },
    [runCloudMutation]
  );

  const handleUpdateDocDeadline = useCallback(
    async (docId: string, deadline: string | null) => {
      let updatedDoc: DocumentRecord | null = null;
      setDocuments((prev) =>
        prev.map((d) => {
          if (d.id !== docId) return d;
          updatedDoc = { ...d, deadline };
          return updatedDoc;
        })
      );
      const existing = await dbGet<DocumentRecord>('documents', docId);
      const merged = updatedDoc || (existing ? { ...existing, deadline } : null);
      if (merged) {
        await dbPut('documents', merged);
        void runCloudMutation((uid) => cloudUpsertDocument(uid, merged));
      }
    },
    [runCloudMutation]
  );

  const handleUpdateSq3rState = useCallback(
    (nextSq3r: Sq3rDocumentState) => {
      setPlanState((prev) => {
        const updated: PersistedPlanState = {
          ...prev,
          sq3rStates: {
            ...(prev.sq3rStates || {}),
            [nextSq3r.docId]: nextSq3r,
          },
        };
        void setSetting('planState', updated);
        void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
        return updated;
      });
    },
    [runCloudMutation]
  );

  const handleOpenBoardForDoc = useCallback((docId: string) => {
    setBoardFilterDocId(docId);
    setCurrentModule('board');
  }, []);

  const handleOpenFeynman = useCallback(
    (
      note: StickyNoteRecord,
      sourceImage: string | null = null,
      sourceText: string | null = null
    ) => {
      setFeynmanTarget({ note, sourceImage, sourceText });
    },
    []
  );

  const settingsCloudInFlightRef = useRef<boolean>(false);
  const pendingCloudSettingsRef = useRef<StudySettings | null>(null);

  const flushSettingsToCloud = useCallback(
    async (settingsToSave: StudySettings) => {
      const currentUser = userRef.current;
      if (!currentUser || !isSupabaseConfigured) return;

      if (settingsCloudInFlightRef.current) {
        pendingCloudSettingsRef.current = settingsToSave;
        return;
      }

      settingsCloudInFlightRef.current = true;
      setSyncStatus('syncing');
      try {
        await cloudSaveStudySettings(currentUser.id, settingsToSave);
        setSyncStatus('synced');
      } catch (err) {
        console.error('Error guardando configuración/tema en Supabase:', err);
        setSyncStatus('error');
        notify(
          formatErrorMessageEs(
            err,
            'No se pudo guardar tu configuración visual en la nube'
          ),
          'warning'
        );
      } finally {
        settingsCloudInFlightRef.current = false;
        const queued = pendingCloudSettingsRef.current;
        if (queued) {
          pendingCloudSettingsRef.current = null;
          void flushSettingsToCloud(queued);
        }
      }
    },
    [notify]
  );

  const handleUpdateSettings = useCallback(
    async (next: StudySettings) => {
      studySettingsRef.current = next;
      setStudySettings(next);
      writeCachedStudySettings(next, userRef.current?.id);
      // Persistir en IndexedDB sin bloquear la subida a Supabase
      void setSetting('studySettings', next).catch((err) => {
        console.warn('[StudyFlow] Error guardando settings en IndexedDB:', err);
      });
      void flushSettingsToCloud(next);
    },
    [flushSettingsToCloud]
  );

  const captureSessionStartSnapshot = useCallback(() => {
    const pagesByDoc: Record<string, number> = {};
    documents.forEach((d) => {
      pagesByDoc[d.id] = d.currentPage || 1;
    });
    sessionStartSnapshotRef.current = {
      pagesByDoc,
      notesCount: notes.length,
      occlusionsCount: occlusions.length,
    };
  }, [documents, notes.length, occlusions.length]);

  const handleSelectStrategy = useCallback(
    async (strategyId: StudyStrategyId) => {
      captureSessionStartSnapshot();
      const next = applyStrategyToSettings(studySettingsRef.current, strategyId);
      await handleUpdateSettings(next);
      const desc = getStrategyDescriptor(strategyId);
      notify(`Estrategia activa: ${desc.name}`, 'success');
    },
    [handleUpdateSettings, captureSessionStartSnapshot, notify]
  );

  const handleToggleAudio = useCallback(async () => {
    const curr = studySettingsRef.current;
    const next: StudySettings = {
      ...curr,
      audioEnabled: !curr.audioEnabled,
    };
    await handleUpdateSettings(next);
    notify(
      next.audioEnabled ? 'Alertas sonoras activadas' : 'Alertas sonoras silenciadas',
      'info'
    );
  }, [handleUpdateSettings, notify]);

  const handleChangeAppearance = useCallback(
    (nextAppearance: AppearanceSettings) => {
      const curr = studySettingsRef.current;
      void handleUpdateSettings({
        ...curr,
        appearance: resolveAppearance(nextAppearance),
      });
    },
    [handleUpdateSettings]
  );

  const handleResetAppearance = useCallback(() => {
    const curr = studySettingsRef.current;
    void handleUpdateSettings({
      ...curr,
      appearance: DEFAULT_APPEARANCE,
    });
    notify('Apariencia restablecida a valores predeterminados', 'info');
  }, [handleUpdateSettings, notify]);

  const handleUpdatePlanState = useCallback(
    async (patch: Partial<PersistedPlanState>) => {
      setPlanState((prev) => {
        const updated = { ...prev, ...patch };
        void setSetting('planState', updated);
        void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
        return updated;
      });
    },
    [runCloudMutation]
  );

  const handleToggleStepCompleted = useCallback(
    async (stepId: string) => {
      setPlanState((prev) => {
        const exists = prev.completedStepIds.includes(stepId);
        const completedStepIds = exists
          ? prev.completedStepIds.filter((id) => id !== stepId)
          : [...prev.completedStepIds, stepId];
        const updated = { ...prev, completedStepIds };
        void setSetting('planState', updated);
        void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
        return updated;
      });
    },
    [runCloudMutation]
  );

  const handleTimerRouteStepCompleted = useCallback(
    (stepId: string, docId: string | null, endPage?: number) => {
      setPlanState((prev) => {
        if (prev.completedStepIds.includes(stepId)) return prev;
        const updated: PersistedPlanState = {
          ...prev,
          completedStepIds: [...prev.completedStepIds, stepId],
        };
        void setSetting('planState', updated);
        void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
        return updated;
      });
      if (docId && endPage) {
        void handleChangePage(docId, endPage);
      }
    },
    [handleChangePage, runCloudMutation]
  );

  const handleAddTask = useCallback(
    async (title: string, docId: string | null, folderId: string | null) => {
      const task: TaskRecord = {
        id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        docId,
        folderId,
        completed: false,
        createdAt: new Date().toISOString(),
      };
      await dbPut('tasks', task);
      setTasks((prev) => [...prev, task]);
      void runCloudMutation((uid) => cloudUpsertTask(uid, task));
      notify('Tarea agregada', 'success');
    },
    [notify, runCloudMutation]
  );

  const handleToggleTask = useCallback(
    async (taskId: string) => {
      let updatedTask: TaskRecord | null = null;
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== taskId) return t;
          updatedTask = { ...t, completed: !t.completed };
          return updatedTask;
        })
      );
      if (updatedTask) {
        await dbPut('tasks', updatedTask);
        void runCloudMutation((uid) => cloudUpsertTask(uid, updatedTask!));
      }
    },
    [runCloudMutation]
  );

  const handleDeleteTask = useCallback(
    async (taskId: string) => {
      await dbDelete('tasks', taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      void runCloudMutation((uid) => cloudDeleteTask(uid, taskId));
      notify('Tarea eliminada', 'info');
    },
    [notify, runCloudMutation]
  );

  const workSyncTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const handleSaveWork = useCallback(
    async (work: StudyWorkDraft) => {
      setWorks((prev) => {
        const exists = prev.some((w) => w.id === work.id);
        if (exists) {
          return prev.map((w) => (w.id === work.id ? work : w));
        }
        return [work, ...prev];
      });
      void dbPut('works', work).catch(() => {});

      const existingTimer = workSyncTimersRef.current.get(work.id);
      if (existingTimer) {
        clearTimeout(existingTimer);
      }
      if (work.isShared && work.sharedRole === 'viewer') {
        return;
      }
      const timer = setTimeout(() => {
        workSyncTimersRef.current.delete(work.id);
        const currentUser = userRef.current;
        void recordEntityVersion({
          entityType: 'work',
          entity: work,
          trigger: 'auto',
          userId: currentUser?.id,
        }).catch(() => {});
        if (currentUser && isSupabaseConfigured) {
          void cloudUpsertWork(currentUser.id, work).catch((err) => {
            console.warn('[StudyFlow] Error sincronizando borrador con la nube:', err);
          });
        }
      }, 800);
      workSyncTimersRef.current.set(work.id, timer);
    },
    []
  );

  const handleCreateNewWork = useCallback(async (template?: AcademicTemplate | null) => {
    const defaultTitle = template ? template.defaultTitle : 'Documento en Blanco';
    const htmlContent = template ? template.htmlContent : '<p></p>';
    const words = template
      ? template.htmlContent.replace(/<[^>]*>/g, ' ').trim().split(/\s+/).length
      : 0;
    const targetWords = template ? template.targetWords : 0;

    const preferredPaper =
      (typeof window !== 'undefined' &&
        (window.localStorage.getItem('sf_writer_default_paper_format') as
          | 'letter'
          | 'legal'
          | 'a4'
          | null)) ||
      'letter';

    const newWork: StudyWorkDraft = {
      id: `work_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: defaultTitle,
      contentHtml: htmlContent,
      contentText: template ? template.name : '',
      wordCount: words,
      targetWordCount: targetWords,
      paperSize: preferredPaper,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Actualizar estado y abrir de inmediato
    setWorks((prev) => [newWork, ...prev]);
    setActiveWorkId(newWork.id);

    void dbPut('works', newWork).catch((err) => {
      console.warn('[StudyFlow] Error persistiendo borrador en IndexedDB (manteniendo en memoria):', err);
    });
    if (userRef.current && isSupabaseConfigured) {
      void cloudUpsertWork(userRef.current.id, newWork).catch((err) => {
        console.warn('[StudyFlow] Error creando borrador en Supabase:', err);
      });
    }
    return newWork;
  }, []);

  const handleDeleteWork = useCallback(
    async (id: string) => {
      const pendingTimer = workSyncTimersRef.current.get(id);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        workSyncTimersRef.current.delete(id);
      }
      const target = works.find((w) => w.id === id);
      if (target && !target.isShared) {
        void recordEntityVersion({
          entityType: 'work',
          entity: target,
          trigger: 'pre_delete',
          userId: userRef.current?.id,
        }).catch(() => {});
        void moveToTrash({
          entityType: 'work',
          entityId: id,
          title: target.title || 'Trabajo sin título',
          payload: target as unknown as Record<string, unknown>,
          userId: userRef.current?.id,
        }).catch(() => {});
      }
      setWorks((prev) => prev.filter((w) => w.id !== id));
      void dbDelete('works', id).catch(() => {});
      if (userRef.current && isSupabaseConfigured) {
        if (target?.isShared && target.shareId) {
          void updateWorkShareStatusOrRole(target.shareId, { status: 'revoked' }).catch((err) => {
            console.warn('[StudyFlow] Error saliendo de redacción compartida:', err);
          });
        } else {
          void cloudDeleteWork(userRef.current.id, id).catch((err) => {
            console.warn('[StudyFlow] Error eliminando borrador en Supabase:', err);
          });
        }
      }
      notify(
        target?.isShared
          ? 'Saliste de la redacción colaborativa'
          : 'Trabajo eliminado del taller de redacción',
        'info'
      );
    },
    [works, notify]
  );

  const handleRenameWork = useCallback(
    async (id: string, newTitle: string) => {
      const existing = works.find((w) => w.id === id);
      if (existing?.isShared && existing.sharedRole === 'viewer') {
        notify('Solo lectura: no puedes renombrar una redacción compartida como lector', 'warning');
        return;
      }
      const cleanTitle = newTitle.trim() || 'Trabajo sin título';
      let targetWork: StudyWorkDraft | null = null;
      setWorks((prev) =>
        prev.map((w) => {
          if (w.id === id) {
            targetWork = {
              ...w,
              title: cleanTitle,
              updatedAt: new Date().toISOString(),
            };
            return targetWork;
          }
          return w;
        })
      );

      if (targetWork) {
        void dbPut('works', targetWork).catch(() => {});
        if (userRef.current && isSupabaseConfigured) {
          void cloudUpsertWork(userRef.current.id, targetWork).catch((err) => {
            console.warn('[StudyFlow] Error sincronizando borrador renombrado:', err);
          });
        }
        notify(`Trabajo renombrado a "${cleanTitle}"`, 'success');
      }
    },
    [works, notify]
  );

  const handleMoveWorkToFolder = useCallback(
    async (workId: string, folderId: string | null) => {
      const existing = works.find((w) => w.id === workId);
      if (!existing) return;
      const updated: StudyWorkDraft = {
        ...existing,
        folderId,
        updatedAt: new Date().toISOString(),
      };
      writeWorkFolderCache(workId, folderId);
      setWorks((prev) => prev.map((w) => (w.id === workId ? updated : w)));
      await dbPut('works', updated).catch(() => {});
      if (
        userRef.current &&
        isSupabaseConfigured &&
        !(updated.isShared && updated.sharedRole === 'viewer')
      ) {
        void cloudUpsertWork(userRef.current.id, updated).catch((err) => {
          console.warn('[StudyFlow] Error actualizando carpeta del borrador:', err);
        });
      }
      const folderName = folderId
        ? folders.find((f) => f.id === folderId)?.name || 'carpeta'
        : 'Sin carpeta';
      notify(`Redacción movida a "${folderName}"`, 'success');
    },
    [works, folders, notify]
  );

  const handleExportWorkToReadings = useCallback(
    async (work: StudyWorkDraft, targetFolderId: string | null) => {
      try {
        const blob = await generateDocxBlob(work.contentHtml, work.title, work.paperSize || 'letter');
        const arrayBuffer = await blob.arrayBuffer();

        const docId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const docName = `${work.title.trim().replace(/[\\/:*?"<>|]/g, '_') || 'Trabajo'}.docx`;

        const newDoc: DocumentRecord = {
          id: docId,
          folderId: targetFolderId,
          name: docName,
          fileType: 'docx',
          size: arrayBuffer.byteLength,
          pageCount: Math.max(1, Math.ceil(work.wordCount / 250)),
          currentPage: 1,
          uploadDate: new Date().toISOString(),
          data: arrayBuffer,
        };

        await dbPut('documents', newDoc);
        setDocuments((prev) => [newDoc, ...prev]);

        await runCloudMutation(async (uid) => {
          await cloudUpsertDocument(uid, newDoc);
          await uploadDocumentBinaryToCloud(uid, newDoc, arrayBuffer);
        });

        setPlanState((prev) => {
          const nextSelected = [...prev.selectedDocIds, docId];
          const nextOrdered = [...prev.orderedDocIds, docId];
          const updated: PersistedPlanState = {
            ...prev,
            selectedDocIds: nextSelected,
            orderedDocIds: nextOrdered,
          };
          void setSetting('planState', updated);
          return updated;
        });

        notify(`"${docName}" agregado exitosamente a Material y Visor`, 'success');
      } catch (err) {
        notify(formatErrorMessageEs(err, 'No se pudo exportar a lectura'), 'error');
      }
    },
    [runCloudMutation, notify]
  );

  // Autenticacion y respaldo JSON
  const handleSignIn = async (identifier: string, password: string) => {
    if (!supabase) return;
    const resolvedEmail = await resolveEmailForLogin(identifier);
    if (!resolvedEmail) {
      throw new Error(
        'No encontramos ninguna cuenta con ese correo o @usuario.'
      );
    }
    const { error } = await supabase.auth.signInWithPassword({
      email: resolvedEmail,
      password,
    });
    if (error) {
      throw new Error(formatErrorMessageEs(error, 'Error al iniciar sesión'));
    }
    notify('Sesión iniciada correctamente', 'success');
  };

  const handleSignUp = async (
    email: string,
    password: string,
    fullName: string,
    username: string
  ) => {
    if (!supabase) return;
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName, username } },
    });
    if (error) {
      throw new Error(formatErrorMessageEs(error, 'Error al registrar la cuenta'));
    }
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('Ya existe una cuenta registrada con ese correo electrónico.');
    }
    notify(
      'Cuenta registrada. Revisa tu correo si Supabase solicita verificación.',
      'success'
    );
  };

  const handleUpdateUsername = async (username: string) => {
    if (!user) return;
    const saved = await updateMyUsername(user.id, username);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(`sf_cached_username_${user.id}`, saved);
      } catch {
        // ignore storage errors
      }
    }
    setUser((prev) => (prev ? { ...prev, username: saved } : prev));
    notify(`Tu @usuario es ahora @${saved}`, 'success');
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    await clearAllLocalData().catch(() => {});
    clearCachedStudySettings();
    cloudHydratedUserIdRef.current = null;
    setFolders([]);
    setDocuments([]);
    setSharedDocuments([]);
    setFriendships([]);
    setIncomingShares([]);
    setCollaboratorsPresence([]);
    setNotes([]);
    setOcclusions([]);
    setTasks([]);
    setWorks([]);
    setActiveWorkId(null);
    setActiveDocId(null);
    setActiveBuffer(null);
    setStudySettings(DEFAULT_STUDY_SETTINGS);
    setUser(null);
    setProfileLoadedFromCloud(false);
    setSyncStatus('local');
    setAccountModalOpen(false);
    notify('Sesión cerrada y caché local limpiada', 'info');
  };

  // Acciones sociales y compartición
  const handleSendFriendRequest = async (addresseeId: string) => {
    if (!user) return;
    await sendFriendRequest(user.id, addresseeId);
    await refreshSocialData(user.id);
    notify('Solicitud de amistad enviada', 'success');
  };

  const handleAcceptFriend = async (friendshipId: string) => {
    if (!user) return;
    await respondFriendRequest(friendshipId, 'accepted');
    await refreshSocialData(user.id);
    notify('Solicitud de amistad aceptada', 'success');
  };

  const handleRejectOrRemoveFriend = async (friendshipId: string) => {
    if (!user) return;
    await removeFriendship(friendshipId);
    await refreshSocialData(user.id);
    notify('Vínculo actualizado', 'info');
  };

  const handleAcceptCopyShare = async (
    share: DocumentShareRecord,
    targetFolderId: string | null
  ) => {
    if (!user) return;
    const { newDoc, copiedNotes } = await acceptDocumentCopy({
      shareId: share.id,
      sourceDocId: share.docId,
      docName: share.docName || 'Documento compartido',
      fileType: share.fileType || 'pdf',
      size: share.size || 0,
      pageCount: share.pageCount || 1,
      storagePath: share.storagePath || null,
      includeNotes: share.includeNotes,
      recipientId: user.id,
      targetFolderId,
    });
    setDocuments((prev) => [...prev, newDoc]);
    if (copiedNotes.length > 0) {
      setNotes((prev) => [...prev, ...copiedNotes]);
    }
    await refreshSocialData(user.id);
    notify(
      `Copia guardada: "${newDoc.name}"${
        copiedNotes.length > 0 ? ` (+${copiedNotes.length} notas)` : ''
      }`,
      'success'
    );
    await handleOpenDocument(newDoc.id, 1);
    setCurrentModule('docs');
  };

  const handleAcceptCollaborativeShare = async (share: DocumentShareRecord) => {
    if (!user) return;
    await updateShareStatusOrRole(share.id, { status: 'accepted' });
    await refreshSocialData(user.id);
    notify(`Te uniste a la sesión colaborativa de "${share.docName}"`, 'success');
    await handleOpenDocument(share.docId, 1);
    setCurrentModule('docs');
  };

  const handleDismissOrLeaveShare = async (shareId: string) => {
    if (!user) return;
    await updateShareStatusOrRole(shareId, { status: 'revoked' });
    await refreshSocialData(user.id);
    notify('Elemento compartido descartado', 'info');
  };

  const handleAcceptWorkCopy = async (share: WorkShareRecord) => {
    if (!user) return;
    let rawContentHtml = '<p></p>';
    let rawContentText = '';
    let rawTargetWords: number | null = null;
    let rawTags: string[] = [];
    let rawPaperSize: 'letter' | 'legal' | 'a4' = share.paperSize || 'letter';

    if (supabase) {
      try {
        const { data } = await supabase
          .from('study_works')
          .select('*')
          .eq('id', share.workId)
          .maybeSingle();
        if (data) {
          rawContentHtml = data.content_html || '<p></p>';
          rawContentText = data.content_text || '';
          rawTargetWords = data.target_word_count ?? null;
          rawTags = data.tags || [];
          rawPaperSize = data.paper_size || share.paperSize || 'letter';
        }
      } catch {
        // Fallback
      }
    }

    const cloned = await acceptWorkCopy({
      shareId: share.id,
      sourceWorkId: share.workId,
      workTitle: share.workTitle || 'Redacción',
      contentHtml: rawContentHtml,
      contentText: rawContentText,
      wordCount: share.wordCount || 0,
      targetWordCount: rawTargetWords,
      tags: rawTags,
      paperSize: rawPaperSize,
      recipientId: user.id,
    });

    setWorks((prev) => [cloned, ...prev]);
    setActiveWorkId(cloned.id);
    setCurrentModule('writer');
    await refreshSocialData(user.id);
    notify(
      `Copia de "${share.workTitle || 'Redacción'}" agregada a tus redacciones`,
      'success'
    );
  };

  const handleAcceptCollaborativeWork = async (share: WorkShareRecord) => {
    if (!user) return;
    let rawContentHtml = '<p></p>';
    let rawContentText = '';
    let rawTargetWords: number | null = null;
    let rawTags: string[] = [];
    let rawPaperSize: 'letter' | 'legal' | 'a4' = share.paperSize || 'letter';

    if (supabase) {
      try {
        const { data } = await supabase
          .from('study_works')
          .select('*')
          .eq('id', share.workId)
          .maybeSingle();
        if (data) {
          rawContentHtml = data.content_html || '<p></p>';
          rawContentText = data.content_text || '';
          rawTargetWords = data.target_word_count ?? null;
          rawTags = data.tags || [];
          rawPaperSize = data.paper_size || share.paperSize || 'letter';
        }
      } catch {
        // Fallback
      }
    }

    const sharedDraft = await acceptCollaborativeWork({
      shareId: share.id,
      workId: share.workId,
      workTitle: share.workTitle || 'Redacción',
      contentHtml: rawContentHtml,
      contentText: rawContentText,
      wordCount: share.wordCount || 0,
      paperSize: rawPaperSize,
      targetWordCount: rawTargetWords,
      tags: rawTags,
      ownerId: share.ownerId,
      ownerUsername:
        share.ownerProfile?.username || share.ownerProfile?.fullName || null,
      role: share.role,
    });

    setWorks((prev) => {
      const filtered = prev.filter((w) => w.id !== sharedDraft.id);
      return [sharedDraft, ...filtered];
    });
    setActiveWorkId(sharedDraft.id);
    setCurrentModule('writer');
    await refreshSocialData(user.id);
    notify(
      `Te uniste a la redacción colaborativa de "${share.workTitle || 'Redacción'}"`,
      'success'
    );
  };

  const handleDismissWorkShare = async (shareId: string) => {
    if (!user) return;
    await updateWorkShareStatusOrRole(shareId, { status: 'revoked' });
    setIncomingWorkShares((prev) => prev.filter((s) => s.id !== shareId));
    notify('Invitación de redacción descartada', 'info');
  };

  const handleOpenSharedWork = (workId: string) => {
    setActiveWorkId(workId);
    setCurrentModule('writer');
  };

  const handleExportBackup = () => {
    const payload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      folders,
      notes,
      tasks,
      studySettings,
      planState,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `StudyFlow_Respaldo_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Respaldo JSON descargado', 'success');
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        folders?: FolderRecord[];
        notes?: StickyNoteRecord[];
        tasks?: TaskRecord[];
        studySettings?: StudySettings;
        planState?: PersistedPlanState;
      };

      if (Array.isArray(parsed.folders)) {
        for (const f of parsed.folders) await dbPut('folders', f);
        setFolders(parsed.folders);
      }
      if (Array.isArray(parsed.notes)) {
        for (const n of parsed.notes) await dbPut('notes', n);
        setNotes(parsed.notes);
      }
      if (Array.isArray(parsed.tasks)) {
        for (const t of parsed.tasks) await dbPut('tasks', t);
        setTasks(parsed.tasks);
      }
      if (parsed.studySettings) {
        const merged: StudySettings = {
          ...DEFAULT_STUDY_SETTINGS,
          ...parsed.studySettings,
          appearance: resolveAppearance(parsed.studySettings.appearance),
        };
        await setSetting('studySettings', merged);
        setStudySettings(merged);
      }
      if (parsed.planState) {
        await setSetting('planState', parsed.planState);
        setPlanState(parsed.planState);
      }
      notify('Respaldo restaurado correctamente', 'success');
    } catch {
      notify('El archivo JSON de respaldo no es válido', 'error');
    }
  };

  const orderedSelectedDocs = useMemo(() => {
    const selectedSet = new Set(planState.selectedDocIds);
    const orderMap = new Map(planState.orderedDocIds.map((id, i) => [id, i]));
    return documents
      .filter((d) => selectedSet.has(d.id))
      .sort((a, b) => {
        const idxA = orderMap.has(a.id) ? orderMap.get(a.id)! : Number.MAX_SAFE_INTEGER;
        const idxB = orderMap.has(b.id) ? orderMap.get(b.id)! : Number.MAX_SAFE_INTEGER;
        return idxA - idxB;
      });
  }, [documents, planState.selectedDocIds, planState.orderedDocIds]);

  const basePlanResult = useMemo(
    () =>
      generateStudyRoute({
        documents: orderedSelectedDocs,
        folders,
        settings: studySettings,
        deadline: planState.deadline,
        completedStepIds: planState.completedStepIds,
        overdueStepIds: planState.overdueStepIds,
      }),
    [
      orderedSelectedDocs,
      folders,
      studySettings,
      planState.deadline,
      planState.completedStepIds,
      planState.overdueStepIds,
    ]
  );

  const planResult = useMemo<StudyPlanResult>(() => {
    const entries = Object.entries(overdueStepAdjustments);
    if (entries.length === 0) return basePlanResult;
    let adjustedSteps = basePlanResult.steps;
    for (const [stepId, info] of entries) {
      adjustedSteps = redistributeStrictTimeboxSteps(
        adjustedSteps,
        stepId,
        info.reachedPage,
        studySettings.speedMinPerPage
      );
    }
    return {
      ...basePlanResult,
      steps: adjustedSteps,
    };
  }, [basePlanResult, overdueStepAdjustments, studySettings.speedMinPerPage]);

  const handleStrictBlockOverdue = useCallback(
    (step: RouteStep, reachedPage: number) => {
      setOverdueStepAdjustments((prev) => ({
        ...prev,
        [step.id]: { reachedPage },
      }));
      setPlanState((prev) => {
        const nextOverdue = Array.from(
          new Set([...(prev.overdueStepIds || []), step.id])
        );
        const updated: PersistedPlanState = {
          ...prev,
          overdueStepIds: nextOverdue,
        };
        void setSetting('planState', updated);
        void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
        return updated;
      });
    },
    [runCloudMutation]
  );

  const getDocCurrentPage = useCallback(
    (docId: string): number => {
      const found =
        documents.find((d) => d.id === docId) ||
        sharedDocuments.find((d) => d.id === docId);
      return found?.currentPage || 1;
    },
    [documents, sharedDocuments]
  );

  const handleFlowtimeCompleted = useCallback(
    (realStudySeconds: number, docId: string | null) => {
      const snap = sessionStartSnapshotRef.current;
      let pagesAdvanced = 0;
      if (docId) {
        const current = getDocCurrentPage(docId);
        const startedAt = snap.pagesByDoc[docId] ?? current;
        pagesAdvanced = Math.max(0, current - startedAt);
      }
      if (pagesAdvanced >= 1 && realStudySeconds >= 60) {
        const realMinPerPage = Number(
          Math.max(0.5, Math.min(30, realStudySeconds / 60 / pagesAdvanced)).toFixed(1)
        );
        void handleUpdateSettings({
          ...studySettings,
          speedMinPerPage: realMinPerPage,
        });
      }
    },
    [getDocCurrentPage, studySettings, handleUpdateSettings]
  );

  const handleStartCalibrationTour = useCallback(
    (sequence?: StudyStrategyId[]) => {
      const tour = createCalibrationTour(sequence);
      const firstStrategy = tour.sequence[0];
      const nextSettings = applyStrategyToSettings(studySettings, firstStrategy);
      void handleUpdateSettings(nextSettings);
      captureSessionStartSnapshot();
      setPlanState((prev) => {
        const updated: PersistedPlanState = { ...prev, calibrationTour: tour };
        void setSetting('planState', updated);
        void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
        return updated;
      });
      setDiagnosticModalOpen(false);
      setCurrentModule('pomodoro');
      notify(
        `Calibración A/B iniciada (${tour.sequence.length} sesiones). Empezando con ${getStrategyDescriptor(firstStrategy).shortName}.`,
        'success'
      );
    },
    [studySettings, handleUpdateSettings, captureSessionStartSnapshot, runCloudMutation, notify]
  );

  const handleCancelCalibrationTour = useCallback(() => {
    setCalibrationSurveyTelemetry(null);
    setPlanState((prev) => {
      const updated: PersistedPlanState = { ...prev, calibrationTour: null };
      void setSetting('planState', updated);
      void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
      return updated;
    });
    notify('Recorrido de Calibración A/B cancelado', 'info');
  }, [runCloudMutation, notify]);

  const handleBreakCompleted = useCallback(
    (telemetry: StudyBlockTelemetry) => {
      if (planState.calibrationTour?.isActive && telemetry.realStudySeconds >= 30) {
        setCalibrationSurveyTelemetry(telemetry);
      }
    },
    [planState.calibrationTour]
  );

  const handleSubmitCalibrationFatigue = useCallback(
    (fatigueRating: 1 | 2 | 3 | 4 | 5) => {
      const telemetry = calibrationSurveyTelemetry;
      const tour = planState.calibrationTour;
      setCalibrationSurveyTelemetry(null);
      if (!telemetry || !tour || !tour.isActive) return;

      const snap = sessionStartSnapshotRef.current;
      let pagesAdvanced = 0;
      documents.forEach((d) => {
        const before = snap.pagesByDoc[d.id] ?? d.currentPage;
        if (d.currentPage > before) {
          pagesAdvanced += d.currentPage - before;
        }
      });
      if (pagesAdvanced === 0 && telemetry.step?.pageCount) {
        pagesAdvanced = telemetry.step.pageCount;
      }
      const notesDelta =
        Math.max(0, notes.length - snap.notesCount) +
        Math.max(0, occlusions.length - snap.occlusionsCount);

      const currentStrategy = tour.sequence[tour.currentIndex] || telemetry.strategyId;
      const metric = buildCalibrationSessionMetric({
        strategyId: currentStrategy,
        realStudySeconds: telemetry.realStudySeconds,
        breakSeconds: telemetry.breakSeconds,
        pagesAdvanced,
        notesAndOcclusionsCreated: notesDelta,
        fatigueRating,
      });

      const nextTour: CalibrationTourState = advanceCalibrationTour(tour, metric);
      setPlanState((prev) => {
        const updated: PersistedPlanState = { ...prev, calibrationTour: nextTour };
        void setSetting('planState', updated);
        void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
        return updated;
      });

      if (nextTour.isActive) {
        const nextStrategy = nextTour.sequence[nextTour.currentIndex];
        const nextSettings = applyStrategyToSettings(studySettings, nextStrategy);
        void handleUpdateSettings(nextSettings);
        captureSessionStartSnapshot();
        notify(
          `Sesión registrada. Siguiente bloque de calibración: ${getStrategyDescriptor(nextStrategy).shortName}.`,
          'success'
        );
      } else if (nextTour.recommendedWinner) {
        notify(
          `Calibración completada: ${getStrategyDescriptor(nextTour.recommendedWinner).name} obtuvo el mejor equilibrio rendimiento/fatiga.`,
          'success'
        );
      }
    },
    [
      calibrationSurveyTelemetry,
      planState.calibrationTour,
      documents,
      notes.length,
      occlusions.length,
      studySettings,
      handleUpdateSettings,
      captureSessionStartSnapshot,
      runCloudMutation,
      notify,
    ]
  );

  const handleStepReopenedAndAdapted = useCallback(
    (step: RouteStep | null, extraMinutes: number) => {
      if (step) {
        setPlanState((prev) => {
          if (!prev.completedStepIds.includes(step.id)) return prev;
          const updated: PersistedPlanState = {
            ...prev,
            completedStepIds: prev.completedStepIds.filter((id) => id !== step.id),
          };
          void setSetting('planState', updated);
          void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
          return updated;
        });
      }

      // Adaptar velocidad estimada de lectura segun tiempo extra consumido
      const currentSpeed = studySettings.speedMinPerPage || 3;
      let nextSpeed = Number((currentSpeed + 0.5).toFixed(1));
      if (step && step.pageCount && step.pageCount > 0) {
        const observedSpeed = (step.durationMinutes + extraMinutes) / step.pageCount;
        nextSpeed = Number(Math.max(currentSpeed + 0.3, observedSpeed).toFixed(1));
      }
      nextSpeed = Math.min(60, Math.max(0.5, nextSpeed));

      const nextSettings: StudySettings = {
        ...studySettings,
        speedMinPerPage: nextSpeed,
      };
      void handleUpdateSettings(nextSettings);
      notify(
        `Descanso aplazado +${extraMinutes} min · Plan adaptado a ${nextSpeed} min/pág`,
        'info'
      );
    },
    [studySettings, handleUpdateSettings, notify, runCloudMutation]
  );

  const handleRequestOpenSegment = useCallback(
    (segment: RouteSegment) => {
      void handleOpenDocument(segment.docId, segment.startPage);
    },
    [handleOpenDocument]
  );

  const diagnosticData: DiagnosticData = planState.diagnostic || DEFAULT_DIAGNOSTIC_DATA;

  const updateDiagnosticData = useCallback(
    (updater: (prev: DiagnosticData) => DiagnosticData) => {
      setPlanState((prev) => {
        const currentDiag = prev.diagnostic || DEFAULT_DIAGNOSTIC_DATA;
        const updated: PersistedPlanState = {
          ...prev,
          diagnostic: updater(currentDiag),
        };
        void setSetting('planState', updated);
        void runCloudMutation((uid) => cloudSavePlanState(uid, updated));
        return updated;
      });
    },
    [runCloudMutation]
  );

  const handleToggleDiagnostic = useCallback(
    (active: boolean) => {
      updateDiagnosticData((prev) => ({ ...prev, isActive: active }));
      notify(
        active
          ? 'Modo Diagnóstico activo: lee algunas páginas para medir tu ritmo real'
          : 'Medición de diagnóstico pausada',
        active ? 'success' : 'info'
      );
    },
    [updateDiagnosticData, notify]
  );

  const handleRecordDiagnosticSample = useCallback(
    (sample: {
      docId: string;
      docName: string;
      fileType: DocumentType;
      page: number;
      addedSeconds: number;
    }) => {
      updateDiagnosticData((prev) => ({
        ...prev,
        samples: mergeReadingSample(prev.samples, sample),
      }));
    },
    [updateDiagnosticData]
  );

  const handleChangeDiagnosticCriterion = useCallback(
    (criterion: DiagnosticCriterion) => {
      updateDiagnosticData((prev) => ({ ...prev, criterion }));
    },
    [updateDiagnosticData]
  );

  const handleChangeLearnerProfile = useCallback(
    (learnerProfile: LearnerProfile) => {
      updateDiagnosticData((prev) => ({ ...prev, learnerProfile }));
    },
    [updateDiagnosticData]
  );

  const handleRemoveDiagnosticSample = useCallback(
    (docId: string, page: number) => {
      updateDiagnosticData((prev) => ({
        ...prev,
        samples: prev.samples.filter(
          (s) => !(s.docId === docId && s.page === page)
        ),
      }));
    },
    [updateDiagnosticData]
  );

  const handleResetDiagnosticSamples = useCallback(() => {
    updateDiagnosticData((prev) => ({ ...prev, samples: [] }));
    notify('Muestras de diagnóstico reiniciadas', 'info');
  }, [updateDiagnosticData, notify]);

  const handleStartDiagnosticInViewer = useCallback(() => {
    updateDiagnosticData((prev) => ({ ...prev, isActive: true }));
    setCurrentModule('docs');
    if (!activeDocId && documents.length > 0) {
      void handleOpenDocument(documents[0].id);
    }
    notify(
      'Modo Diagnóstico activado: lee 3–5 páginas en el visor y revisa tu perfil recomendado',
      'success'
    );
  }, [updateDiagnosticData, activeDocId, documents, handleOpenDocument, notify]);

  const handleApplyDiagnosticProfile = useCallback(
    (rec: DiagnosticRecommendation) => {
      const nextSettings: StudySettings = {
        ...studySettings,
        presetId: 'custom',
        studyMinutes: rec.recommendedSettings.studyMinutes,
        shortBreakMinutes: rec.recommendedSettings.shortBreakMinutes,
        longBreakMinutes: rec.recommendedSettings.longBreakMinutes,
        longBreakEveryNBlocks: rec.recommendedSettings.longBreakEveryNBlocks,
        speedMinPerPage: rec.recommendedSettings.speedMinPerPage,
        pagesPerBlock: rec.recommendedSettings.pagesPerBlock,
      };
      void handleUpdateSettings(nextSettings);
      updateDiagnosticData((prev) => ({
        ...prev,
        isActive: false,
        lastAppliedAt: new Date().toISOString(),
      }));
      setDiagnosticModalOpen(false);
      notify(
        `Perfil calibrado aplicado: ${rec.recommendedSettings.studyMinutes}/${rec.recommendedSettings.shortBreakMinutes}/${rec.recommendedSettings.longBreakMinutes} min @ ${rec.recommendedSettings.speedMinPerPage} min/pág`,
        'success'
      );
    },
    [studySettings, handleUpdateSettings, updateDiagnosticData, notify]
  );

  const handleApplyStrategyMatch = useCallback(
    (match: StrategyMatchSuggestion, rec: DiagnosticRecommendation) => {
      captureSessionStartSnapshot();
      const baseApplied = applyStrategyToSettings(studySettings, match.strategyId);
      const nextSettings: StudySettings = {
        ...baseApplied,
        ...match.suggestedSettings,
        speedMinPerPage: rec.recommendedSettings.speedMinPerPage,
      };
      void handleUpdateSettings(nextSettings);
      updateDiagnosticData((prev) => ({
        ...prev,
        isActive: false,
        lastAppliedAt: new Date().toISOString(),
      }));
      setDiagnosticModalOpen(false);
      notify(
        `Sistema aplicado: ${match.title} + ${match.synthesisLabel}`,
        'success'
      );
    },
    [studySettings, handleUpdateSettings, updateDiagnosticData, captureSessionStartSnapshot, notify]
  );

  const activeDoc = useMemo(
    () =>
      documents.find((d) => d.id === activeDocId) ||
      sharedDocuments.find((d) => d.id === activeDocId) ||
      null,
    [documents, sharedDocuments, activeDocId]
  );

  // Canje automático de enlace compartido (?share=TOKEN o ?shareWork=TOKEN) tras iniciar sesión
  useEffect(() => {
    if (!user?.id || !profileLoadedFromCloud || !isSupabaseConfigured) return;
    if (typeof window === 'undefined') return;

    // 1. Enlace de documento de lectura
    const pendingToken = window.sessionStorage.getItem('sf_pending_share_token');
    if (pendingToken) {
      window.sessionStorage.removeItem('sf_pending_share_token');
      void (async () => {
        try {
          const result = await redeemShareLink(pendingToken);
          await refreshSocialData(user.id);
          if (result.shareMode === 'collaborative') {
            notify(
              `Te uniste a la sesión colaborativa de "${result.docName}"`,
              'success'
            );
            await handleOpenDocument(result.docId, 1);
            setCurrentModule('docs');
          } else {
            notify(
              `Copia de "${result.docName}" lista para guardar en tu biblioteca.`,
              'info'
            );
            setFriendsModalOpen(true);
          }
        } catch (err) {
          notify(
            formatErrorMessageEs(err, 'No se pudo abrir el enlace compartido'),
            'warning'
          );
        }
      })();
    }

    // 2. Enlace de redacción / trabajo
    const pendingWorkToken = window.sessionStorage.getItem('sf_pending_work_share_token');
    if (pendingWorkToken) {
      window.sessionStorage.removeItem('sf_pending_work_share_token');
      void (async () => {
        try {
          const result = await redeemWorkShareLink(pendingWorkToken);
          await refreshSocialData(user.id);
          if (result.shareMode === 'collaborative') {
            const sharedDraft = await acceptCollaborativeWork({
              shareId: result.shareId,
              workId: result.workId,
              workTitle: result.workTitle,
              contentHtml: result.contentHtml,
              contentText: result.contentText,
              wordCount: result.wordCount,
              paperSize: result.paperSize,
              targetWordCount: result.targetWordCount,
              tags: result.tags,
              ownerId: result.ownerId,
              ownerUsername: result.ownerUsername,
              role: result.role,
            });
            setWorks((prev) => {
              const filtered = prev.filter((w) => w.id !== sharedDraft.id);
              return [sharedDraft, ...filtered];
            });
            setActiveWorkId(sharedDraft.id);
            setCurrentModule('writer');
            notify(
              `Te uniste a la redacción colaborativa de "${result.workTitle}"`,
              'success'
            );
          } else {
            notify(
              `Copia de redacción "${result.workTitle}" lista para agregar a tus trabajos`,
              'info'
            );
            setFriendsModalOpen(true);
          }
        } catch (err) {
          notify(
            formatErrorMessageEs(err, 'No se pudo abrir el enlace de redacción compartido'),
            'warning'
          );
        }
      })();
    }

    // 3. Enlace de carpeta compartida (?folderShare=TOKEN)
    const pendingFolderToken = window.sessionStorage.getItem('sf_pending_folder_share_token');
    if (pendingFolderToken) {
      window.sessionStorage.removeItem('sf_pending_folder_share_token');
      void (async () => {
        try {
          const result = await redeemFolderShareLink(pendingFolderToken);
          await refreshSocialData(user.id);
          notify(
            `Te uniste a la carpeta compartida "${result.folderName}"`,
            'success'
          );
        } catch (err) {
          notify(
            formatErrorMessageEs(err, 'No se pudo abrir la carpeta compartida'),
            'warning'
          );
        }
      })();
    }
  }, [user?.id, profileLoadedFromCloud, refreshSocialData, handleOpenDocument, notify]);

  // Suscripción Realtime de notas y presencia para el documento activo
  useEffect(() => {
    collabHandleRef.current?.unsubscribe();
    collabHandleRef.current = null;
    setCollaboratorsPresence([]);

    if (!user?.id || !activeDocId || !isSupabaseConfigured) return;

    const currentDoc =
      documents.find((d) => d.id === activeDocId) ||
      sharedDocuments.find((d) => d.id === activeDocId);

    const handle = subscribeToDocumentCollaboration({
      docId: activeDocId,
      userId: user.id,
      username: user.username || user.fullName || 'estudiante',
      fullName: user.fullName || 'Estudiante',
      initialPage: currentDoc?.currentPage || 1,
      onNoteUpsert: (incomingNote) => {
        setNotes((prev) => {
          const exists = prev.some((n) => n.id === incomingNote.id);
          if (exists) {
            return prev.map((n) => (n.id === incomingNote.id ? incomingNote : n));
          }
          return [...prev, incomingNote];
        });
        void dbPut('notes', incomingNote);
      },
      onNoteDelete: (deletedNoteId) => {
        setNotes((prev) => prev.filter((n) => n.id !== deletedNoteId));
        void dbDelete('notes', deletedNoteId);
      },
      onPresenceChange: (peers) => {
        setCollaboratorsPresence(peers);
      },
    });

    collabHandleRef.current = handle;
return () => {
      handle.unsubscribe();
      if (collabHandleRef.current === handle) {
        collabHandleRef.current = null;
      }
    };
  }, [user?.id, user?.username, user?.fullName, activeDocId]);

  const handleRestoreWorkVersion = useCallback(
    async (workId: string, restored: Partial<StudyWorkDraft>) => {
      const existing = works.find((w) => w.id === workId);
      const now = new Date().toISOString();
      const nextWork: StudyWorkDraft = {
        id: workId,
        title: restored.title || existing?.title || 'Trabajo restaurado',
        contentHtml: restored.contentHtml ?? existing?.contentHtml ?? '<p></p>',
        contentText: restored.contentText ?? existing?.contentText ?? '',
        wordCount: Number(restored.wordCount ?? existing?.wordCount ?? 0),
        targetWordCount: restored.targetWordCount ?? existing?.targetWordCount ?? null,
        tags: restored.tags ?? existing?.tags ?? [],
        paperSize: restored.paperSize ?? existing?.paperSize ?? 'letter',
        folderId: restored.folderId ?? existing?.folderId ?? null,
        linkedDocId: restored.linkedDocId ?? existing?.linkedDocId ?? null,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };
      await dbPut('works', nextWork);
      setWorks((prev) => {
        const exists = prev.some((w) => w.id === workId);
        return exists ? prev.map((w) => (w.id === workId ? nextWork : w)) : [nextWork, ...prev];
      });
      void runCloudMutation((uid) => cloudUpsertWork(uid, nextWork));
    },
    [works, runCloudMutation]
  );

  const handleRestoreNoteVersion = useCallback(
    async (noteId: string, restored: Partial<StickyNoteRecord>) => {
      const existing = notes.find((n) => n.id === noteId);
      const nextNote: StickyNoteRecord = {
        ...(existing || {
          id: noteId,
          docId: null,
          page: null,
          xRatio: null,
          yRatio: null,
          content: '',
          color: 'yellow',
          zone: 'ideas',
          createdAt: new Date().toISOString(),
        }),
        ...restored,
        id: noteId,
      };
      await dbPut('notes', nextNote);
      setNotes((prev) => {
        const exists = prev.some((n) => n.id === noteId);
        return exists ? prev.map((n) => (n.id === noteId ? nextNote : n)) : [...prev, nextNote];
      });
      void runCloudMutation((uid) => cloudUpsertNote(uid, nextNote));
    },
    [notes, runCloudMutation]
  );

  const handleRestoreFromTrash = useCallback(
    async (item: import('./types/studyflow').BackupTrashRecord) => {
      if (item.entityType === 'work') {
        const w = item.payload as unknown as StudyWorkDraft;
        await dbPut('works', w);
        setWorks((prev) => [w, ...prev.filter((x) => x.id !== w.id)]);
        void runCloudMutation((uid) => cloudUpsertWork(uid, w));
      } else if (item.entityType === 'note') {
        const n = item.payload as unknown as StickyNoteRecord;
        await dbPut('notes', n);
        setNotes((prev) => [...prev.filter((x) => x.id !== n.id), n]);
        void runCloudMutation((uid) => cloudUpsertNote(uid, n));
      } else if (item.entityType === 'folder') {
        const f = item.payload as unknown as FolderRecord;
        await dbPut('folders', f);
        setFolders((prev) => [...prev.filter((x) => x.id !== f.id), f]);
        void runCloudMutation((uid) => cloudUpsertFolder(uid, f));
      } else if (item.entityType === 'document') {
        const d = item.payload as unknown as DocumentRecord;
        await dbPut('documents', d);
        setDocuments((prev) => [...prev.filter((x) => x.id !== d.id), d]);
        void runCloudMutation((uid) => cloudUpsertDocument(uid, d));
      }
    },
    [runCloudMutation]
  );

  const handleImportPortableBundle = useCallback(
    async (bundle: import('./types/studyflow').PortableBackupBundle) => {
      for (const f of bundle.folders || []) {
        await dbPut('folders', f);
      }
      for (const w of bundle.works || []) {
        await dbPut('works', w);
        void runCloudMutation((uid) => cloudUpsertWork(uid, w));
      }
      for (const n of bundle.notes || []) {
        await dbPut('notes', n);
        void runCloudMutation((uid) => cloudUpsertNote(uid, n));
      }
      for (const t of bundle.tasks || []) {
        await dbPut('tasks', t);
        void runCloudMutation((uid) => cloudUpsertTask(uid, t));
      }
      await hydrateFromLocal();
    },
    [hydrateFromLocal, runCloudMutation]
  );

  const handleAcceptFolderShare = useCallback(
    async (share: import('./types/studyflow').FolderShareRecord) => {
      await updateFolderShareStatusOrRole(share.id, { status: 'accepted' });
      if (user) {
        await refreshSocialData(user.id);
      }
      notify(`Carpeta "${share.folderName || 'Compartida'}" agregada`, 'success');
    },
    [user, refreshSocialData, notify]
  );

  const handleDismissOrLeaveFolderShare = useCallback(
    async (shareId: string) => {
      await removeFolderShare(shareId);
      if (user) {
        await refreshSocialData(user.id);
      }
      notify('Invitación de carpeta descartada', 'info');
    },
    [user, refreshSocialData, notify]
  );

  return (
    <TimerProvider
      settings={studySettings}
      plannedSteps={planResult.steps}
      getDocCurrentPage={getDocCurrentPage}
      onNotify={notify}
      onStepCompleted={handleTimerRouteStepCompleted}
      onStrictBlockOverdue={handleStrictBlockOverdue}
      onBreakCompleted={handleBreakCompleted}
      onFlowtimeCompleted={handleFlowtimeCompleted}
      onStepReopenedAndAdapted={handleStepReopenedAndAdapted}
      onRequestOpenSegment={handleRequestOpenSegment}
    >
      <WorkspaceShell
        currentModule={currentModule}
        setCurrentModule={setCurrentModule}
        folders={folders}
        sharedFolders={sharedFolders}
        documents={documents}
        sharedDocuments={sharedDocuments}
        collaboratorsPresence={collaboratorsPresence}
        notes={notes}
        occlusions={occlusions}
        tasks={tasks}
        works={works}
        sharedFolderWorks={sharedFolderWorks}
        studySettings={studySettings}
        planState={planState}
        planResult={planResult}
        activeDocId={activeDocId}
        activeBuffer={activeBuffer}
        highlightedNoteId={highlightedNoteId}
        isLoadingBuffer={isLoadingBuffer}
        isUploading={isUploading}
        user={user}
        syncStatus={syncStatus}
        onOpenAccountModal={() => setAccountModalOpen(true)}
        onOpenFeedbackModal={() => setFeedbackModalOpen(true)}
        onOpenBackupCenter={() => {
          setBackupEntityFilter(null);
          setBackupCenterOpen(true);
        }}
        onOpenFriendsModal={() => setFriendsModalOpen(true)}
        onShareDocument={(doc) => setShareDocTarget(doc)}
        onShareFolder={(folder) => setShareFolderTarget(folder)}
        onShareWork={(work) => {
          setShareWorkTarget(work);
          setShareWorkModalOpen(true);
        }}
        friendships={friendships}
        notificationsSlot={
          <NotificationsBell
            currentUserId={user?.id || null}
            friendships={friendships}
            incomingShares={incomingShares}
            incomingWorkShares={incomingWorkShares}
            folders={folders}
            onAcceptFriend={handleAcceptFriend}
            onRejectFriend={handleRejectOrRemoveFriend}
            onAcceptCopyShare={handleAcceptCopyShare}
            onAcceptCollaborativeShare={handleAcceptCollaborativeShare}
            onDismissShare={handleDismissOrLeaveShare}
            onAcceptWorkCopy={handleAcceptWorkCopy}
            onAcceptCollaborativeWork={handleAcceptCollaborativeWork}
            onDismissWorkShare={handleDismissWorkShare}
            onOpenFriendsModal={() => setFriendsModalOpen(true)}
          />
        }
        onOpenAppearanceModal={() => setAppearanceModalOpen(true)}
        onToggleAudio={handleToggleAudio}
        onCreateFolder={handleCreateFolder}
        onDeleteFolder={handleDeleteFolder}
        onUploadFiles={handleUploadFiles}
        onOpenDocument={handleOpenDocument}
        onMoveDocumentToFolder={handleMoveDocumentToFolder}
        onDeleteDocument={handleDeleteDocument}
        onChangePage={handleChangePage}
        onCreateNote={handleCreateNote}
        onUpdateNote={handleUpdateNote}
        onDeleteNote={handleDeleteNote}
        onCreateOcclusion={handleCreateOcclusion}
        onUpdateOcclusion={handleUpdateOcclusion}
        onDeleteOcclusion={handleDeleteOcclusion}
        onUpdateSq3rState={handleUpdateSq3rState}
        boardFilterDocId={boardFilterDocId}
        onOpenBoardForDoc={handleOpenBoardForDoc}
        onOpenFeynman={handleOpenFeynman}
        onOpenNoteLocation={(docId, page, noteId) =>
          void handleOpenNoteLocation(docId, page, noteId)
        }
        diagnosticData={diagnosticData}
        onToggleDiagnostic={handleToggleDiagnostic}
        onRecordDiagnosticSample={handleRecordDiagnosticSample}
        onOpenDiagnosticModal={() => setDiagnosticModalOpen(true)}
        onStartDiagnosticInViewer={handleStartDiagnosticInViewer}
        onUpdateSettings={handleUpdateSettings}
        onSelectStrategy={handleSelectStrategy}
        onUpdatePlanState={handleUpdatePlanState}
        onUpdateDocDeadline={handleUpdateDocDeadline}
        calibrationTour={planState.calibrationTour || null}
        onStartCalibrationTour={handleStartCalibrationTour}
        onCancelCalibrationTour={handleCancelCalibrationTour}
        onToggleStepCompleted={handleToggleStepCompleted}
        onAddTask={handleAddTask}
        onToggleTask={handleToggleTask}
        onDeleteTask={handleDeleteTask}
        onSaveWork={handleSaveWork}
        onCreateNewWork={handleCreateNewWork}
        onDeleteWork={handleDeleteWork}
        onRenameWork={handleRenameWork}
        onMoveWorkToFolder={handleMoveWorkToFolder}
        onExportWorkToReadings={handleExportWorkToReadings}
        activeWorkId={activeWorkId}
        onSelectWork={setActiveWorkId}
        onNotify={notify}
        sidebarOpen={sidebarOpen}
        onSetSidebarOpen={setSidebarOpen}
        onOpenTutorial={() => setTutorialOpen(true)}
        forcePomodoroSessionKey={forcePomodoroSessionKey}
      />

      <ConfirmModal
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || ''}
        message={pendingConfirm?.message || ''}
        confirmLabel={pendingConfirm?.confirmLabel || 'Aceptar'}
        danger={pendingConfirm?.danger}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          const action = pendingConfirm?.onConfirm;
          setPendingConfirm(null);
          if (action) void action();
        }}
      />

      <AccountModal
        open={accountModalOpen}
        user={user}
        syncStatus={syncStatus}
        onClose={() => setAccountModalOpen(false)}
        onSignIn={handleSignIn}
        onSignUp={handleSignUp}
        onUpdateUsername={handleUpdateUsername}
        onSignOut={handleSignOut}
        onSyncNow={() =>
          user ? hydrateFromCloud(user) : Promise.resolve()
        }
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        onOpenFeedback={() => setFeedbackModalOpen(true)}
      />

      <FeedbackModal
        open={feedbackModalOpen}
        onClose={() => setFeedbackModalOpen(false)}
        user={user}
      />

      <UsernameOnboardingModal
        open={Boolean(
          user && profileLoadedFromCloud && !user.username && !usernamePromptDismissed
        )}
        fullName={user?.fullName || ''}
        onSaveUsername={handleUpdateUsername}
        onDismiss={() => setUsernamePromptDismissed(true)}
      />

      <FriendsAndSharesModal
        open={friendsModalOpen}
        user={user}
        friendships={friendships}
        incomingShares={incomingShares}
        incomingWorkShares={incomingWorkShares}
        incomingFolderShares={incomingFolderShares}
        folders={folders}
        onAcceptFolderShare={handleAcceptFolderShare}
        onDismissOrLeaveFolderShare={handleDismissOrLeaveFolderShare}
        onClose={() => setFriendsModalOpen(false)}
        onSendFriendRequest={handleSendFriendRequest}
        onAcceptFriend={handleAcceptFriend}
        onRejectOrRemoveFriend={handleRejectOrRemoveFriend}
        onAcceptCopyShare={handleAcceptCopyShare}
        onAcceptCollaborativeShare={handleAcceptCollaborativeShare}
        onOpenSharedDocument={(docId) => void handleOpenDocument(docId)}
        onDismissOrLeaveShare={handleDismissOrLeaveShare}
        onAcceptWorkCopy={handleAcceptWorkCopy}
        onAcceptCollaborativeWork={handleAcceptCollaborativeWork}
        onOpenSharedWork={handleOpenSharedWork}
        onDismissOrLeaveWorkShare={handleDismissWorkShare}
      />

      <ShareDocumentModal
        open={Boolean(shareDocTarget)}
        doc={shareDocTarget}
        user={user}
        friendships={friendships}
        onClose={() => setShareDocTarget(null)}
        onOpenFriendsModal={() => setFriendsModalOpen(true)}
        onNotify={notify}
      />

      <ShareFolderModal
        open={Boolean(shareFolderTarget)}
        folder={shareFolderTarget}
        user={user}
        friendships={friendships}
        onClose={() => setShareFolderTarget(null)}
        onOpenFriendsModal={() => setFriendsModalOpen(true)}
        onNotify={notify}
      />

      <BackupCenterModal
        open={backupCenterOpen}
        onClose={() => setBackupCenterOpen(false)}
        initialEntityFilter={backupEntityFilter}
        userId={user?.id || null}
        works={works}
        documents={documents}
        notes={notes}
        folders={folders}
        tasks={tasks}
        onRestoreWorkVersion={handleRestoreWorkVersion}
        onRestoreNoteVersion={handleRestoreNoteVersion}
        onRestoreFromTrash={handleRestoreFromTrash}
        onImportPortableBundle={handleImportPortableBundle}
        onNotify={notify}
      />

      <ShareWorkModal
        open={shareWorkModalOpen}
        work={shareWorkTarget}
        user={user}
        friendships={friendships}
        onClose={() => {
          setShareWorkModalOpen(false);
          setShareWorkTarget(null);
        }}
        onOpenFriendsModal={() => setFriendsModalOpen(true)}
        onNotify={notify}
      />

      <DiagnosticModal
        open={diagnosticModalOpen}
        isActive={diagnosticData.isActive}
        activeDoc={activeDoc}
        documents={orderedSelectedDocs.length > 0 ? orderedSelectedDocs : documents}
        hoursUntilDeadline={planResult.hoursUntilDeadline}
        samples={diagnosticData.samples}
        criterion={diagnosticData.criterion}
        learnerProfile={diagnosticData.learnerProfile || DEFAULT_LEARNER_PROFILE}
        onClose={() => setDiagnosticModalOpen(false)}
        onToggleDiagnostic={handleToggleDiagnostic}
        onChangeCriterion={handleChangeDiagnosticCriterion}
        onChangeLearnerProfile={handleChangeLearnerProfile}
        onRemoveSample={handleRemoveDiagnosticSample}
        onResetSamples={handleResetDiagnosticSamples}
        onApplyRecommendation={handleApplyDiagnosticProfile}
        onApplyStrategyMatch={handleApplyStrategyMatch}
        onStartCalibrationFromMatches={handleStartCalibrationTour}
      />

      <FeynmanModal
        open={Boolean(feynmanTarget)}
        note={feynmanTarget?.note || null}
        sourceDoc={
          feynmanTarget?.note.docId
            ? documents.find((d) => d.id === feynmanTarget.note.docId) ||
              sharedDocuments.find((d) => d.id === feynmanTarget.note.docId) ||
              null
            : null
        }
        sourcePageImage={feynmanTarget?.sourceImage || null}
        sourcePageText={feynmanTarget?.sourceText || null}
        onClose={() => setFeynmanTarget(null)}
        onSaveFeynman={handleUpdateNote}
        onAddReviewTask={handleAddTask}
        onNotify={notify}
      />

      <AppearanceModal
        open={appearanceModalOpen}
        appearance={resolvedAppearance}
        onChange={handleChangeAppearance}
        onReset={handleResetAppearance}
        onClose={() => setAppearanceModalOpen(false)}
      />

      <AuthWelcomeModal
        open={authWelcomeOpen}
        onOpenSignIn={handleOpenSignInFromWelcome}
        onDismiss={handleDismissAuthWelcome}
      />

      <TutorialOverlay
        open={tutorialOpen && !authWelcomeOpen && !accountModalOpen}
        onClose={handleCloseTutorial}
        onNavigateModule={setCurrentModule}
        onEnsureSidebarOpen={handleEnsureSidebarOpen}
        onEnsurePomodoroSession={handleEnsurePomodoroSession}
      />

      {/* Encuesta rápida de 1 clic al finalizar descanso en Calibración A/B */}
      {calibrationSurveyTelemetry && (
        <div className="fixed bottom-4 right-4 z-50 max-w-xs w-full bg-slate-900/95 backdrop-blur-xl border border-emerald-500/45 rounded-2xl p-3.5 shadow-2xl space-y-2.5 fade-in">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300 block">
                Calibración A/B · Encuesta 1 clic
              </span>
              <h4 className="text-xs font-semibold text-white mt-0.5">
                ¿Qué nivel de fatiga sentiste con{' '}
                {getStrategyDescriptor(calibrationSurveyTelemetry.strategyId).shortName}?
              </h4>
            </div>
            <button
              type="button"
              onClick={() => setCalibrationSurveyTelemetry(null)}
              className="text-slate-400 hover:text-white text-xs px-1"
              title="Omitir"
            >
              ×
            </button>
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {([1, 2, 3, 4, 5] as const).map((rating) => (
              <button
                key={rating}
                type="button"
                onClick={() => handleSubmitCalibrationFatigue(rating)}
                className="py-1.5 rounded-xl bg-slate-950 hover:bg-emerald-600 border border-slate-700 hover:border-emerald-400 text-xs font-mono font-bold text-white transition-colors"
                title={
                  rating === 1
                    ? '1 - Muy fresco'
                    : rating === 5
                      ? '5 - Agotado'
                      : `Nivel ${rating}`
                }
              >
                {rating}
              </button>
            ))}
          </div>
          <div className="flex justify-between text-[10px] text-slate-400 px-0.5">
            <span>1 = Muy fresco</span>
            <span>5 = Fatiga alta</span>
          </div>
        </div>
      )}

      <ToastContainer toasts={toasts} />
    </TimerProvider>
  );
};

export default App;

