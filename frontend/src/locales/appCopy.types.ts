// 自动生成：npm run locales:types（由 locales/en/app.json 与 app.schema.json 得出）。请勿手改。
export type AppCopy = {
  login: string
  logout: string
  signedIn: string
  goLogin: string
  closeError: string
  closeNotice: string
  backHome: string
  backWorkbench: string
  homeTitle: string
  brandName: string
  workbenchTitle: string
  workbenchSubEr: string
  workbenchSubUc: string
  workbenchSubSeq: string
  kindAria: string
  kindUsecase: string
  kindSequence: string
  busyLayout: string
  busyGenerate: string
  busyLayoutEllipsis: string
  busyGenerateEllipsis: string
  applyRatio: string
  updateFormat: string
  renderSaved: string
  reLayout: string
  fixLeftFirst: string
  submitLayout: string
  tokenUsage: string
  apiPlatform: string
  channelReady: string
  channelWarn: string
  channelIdle: string
  channelConnect: string
  channelModels: string
  channelNoModel: string
  channelOpenTitle: string
  channelOpenNamed: (name: string, model: string) => string
  channelHintReady: (name: string) => string
  channelHintWarn: (name: string) => string
  channelHintIdle: string
  keptPreview: string
  needLogin: string
  needLoginRender: string
  needLoginUcRender: string
  needLoginUcGen: string
  needLoginSeqRender: string
  needLoginSeqGen: string
  needLoginErGen: string
  layoutFailed: string
  ucLayoutFailed: string
  seqLayoutFailed: string
  genFailed: string
  ratioFailed: string
  retryLater: string
  unknownError: string
  reviewUnavailable: string
  panelStart: string
  panelSpec: string
  importJson: string
  exportJson: string
  clearLocalDraft: string
  clearLocalDraftConfirm: string
  draftRestored: string
  draftRestoredHint: string
  draftRestoredRelayout: string
  draftCleared: string
  draftAutoSaved: string
  draftSaveFailed: string
  actors: string
  useCases: string
  links: string
  deps: string
  entities: string
  relations: string
  attrs: string
  titleField: string
  titlePhEr: string
  titlePhUc: string
  titlePhSeq: string
  systemField: string
  systemPh: string
  addActor: string
  addUseCase: string
  addLink: string
  addDep: string
  addEntity: string
  addRelation: string
  addSeqMessage: string
  emptyActors: string
  emptyUseCases: string
  emptyLinks: string
  emptyDeps: string
  emptyEntities: string
  emptyRelationsNeedEntities: string
  emptyRelations: string
  emptySeqParticipants: string
  emptySeqMessages: string
  needActorsAndUseCases: string
  needTwoUseCases: string
  needTwoEntities: string
  needTwoSeqParticipants: string
  openManualUc: string
  openManualEr: string
  openManualSeq: string
  sampleUc: string
  sampleSeq: string
  loadSampleSeq: string
  seqParticipants: string
  seqMessages: string
  seqKindActor: string
  seqKindObject: string
  seqParticipantKind: string
  seqMessageFrom: string
  seqMessageTo: string
  seqMessageType: string
  seqMessageLabel: string
  seqMessageLabelPh: string
  seqTypeSync: string
  seqTypeAsync: string
  seqTypeReturn: string
  sampleEr: string
  loadSampleUc: string
  loadSampleEr: string
  channelGenReady: (name: string) => string
  channelGenWarn: (name: string) => string
  issuesLeft: (n: number) => string
  issuesLeftEr: (n: number) => string
  issuesMore: (n: number) => string
  warnOkUc: (n: number) => string
  warnOkEr: (n: number) => string
  acceptanceTitle: string
  acceptanceStale: string
  acceptanceAccepted: string
  acceptanceRejected: string
  acceptanceNeedsConfirm: string
  acceptanceScopeEn: string
  layoutConflictsTitle: string
  layoutConflictsLast: string
  layoutConflictsMetrics: string
  layoutConflictsKeptPreview: string
  layoutConflictsNoImage: string
  ucLimits: (a: number, u: number, l: number, d: number, name: number) => string
  erLimits: (e: number, r: number, a: number, name: number) => string
  countUc: (a: number, u: number, l: number) => string
  countEr: (e: number, r: number) => string
  countSeq: (p: number, m: number) => string
  describeEmptyUc: string
  describeEmptyEr: string
  describeEmptySeq: string
  describeOver: (limit: number, n: number) => string
  confirmReplaceUc: (summary: string) => string
  confirmReplaceEr: (summary: string) => string
  confirmReplaceSeq: (summary: string) => string
  confirmReplaceWhileWaiting: string
  confirmLoadGenerated: string
  cancelledKeep: string
  stopGeneration: string
  generationStopped: string
  generationStopHint: string
  cancelledKeepDraft: string
  summaryUc: (a: number, u: number) => string
  summarySeq: (p: number, m: number) => string
  summaryEr: (e: number, r: number) => string
  modelSpecBad: string
  adjustRetry: string
  viewResult: string
  loadGenerated: string
  loadedErSpec: string
  loadedUcSpec: string
  loadedSeqSpec: string
  pendingConfirm: (note: string) => string
  genUcDone: (rendered: boolean, a: number, u: number) => string
  genSeqDone: (rendered: boolean, p: number, m: number) => string
  genErDone: (rendered: boolean, e: number, r: number) => string
  nextScene: string
  nextSeq: string
  nextSystem: string
  newSpecNotRendered: string
  specInForm: string
  specKept: string
  actorDefault: string
  useCaseDefault: string
  participantDefault: string
  messageDefault: string
  entityDefault: string
  unnamed: string
  unnamedEntity: string
  confirmDelActor: (name: string, n: number) => string
  confirmDelSeqParticipant: (name: string, n: number) => string
  confirmDelUseCase: (name: string, parts: string) => string
  nLinks: (n: number) => string
  nDeps: (n: number) => string
  confirmDelEntity: (name: string, n: number) => string
  confirmSampleEr: (summary: string) => string
  confirmSampleUc: (summary: string) => string
  confirmSampleSeq: (summary: string) => string
  confirmImportEr: (summary: string) => string
  confirmImportUc: (summary: string) => string
  confirmImportSeq: (summary: string) => string
  sampleLoadedEr: (rendered: boolean, e: number, r: number) => string
  sampleLoadedUc: (rendered: boolean, a: number, u: number) => string
  sampleLoadedSeq: (rendered: boolean, p: number, m: number) => string
  specReadyRender: string
  specReadyLogin: string
  viewPreview: string
  imported: (file: string, rendered: boolean, e: number, r: number) => string
  exported: (name: string) => string
  exportedUc: string
  exportedWithLayout: string
  exportedSeq: string
  exportedErPos: string
  exportedEr: string
  importFailed: string
  importReadFail: string
  importBadJson: (file: string, detail: string) => string
  importUcBad: string
  importSeqBad: string
  importErBad: string
  importedUc: (file: string, rendered: boolean, a: number, u: number) => string
  importedSeq: (file: string, rendered: boolean, p: number, m: number) => string
  sampleLoadedUcDetail: (a: number, u: number, l: number, d: number) => string
  specReadyRelayout: string
  themeToLight: string
  themeToDark: string
  canvasRatio: string
  canvasAuto: string
  form: {
    entityN: (n: number) => string
    entityRefs: (n: number) => string
    delEntity: string
    delEntityAria: (name: string | number) => string
    entityName: string
    entityPh: string
    attrsCount: (n: number) => string
    addAttr: string
    attrHint: string
    markPk: string
    attrPkAria: (n: number) => string
    attrName: string
    delAttr: string
    delAttrAria: (name: string | number) => string
    relationN: (n: number) => string
    selfRel: string
    ternary: string
    delRelation: string
    delRelationAria: (name: string | number) => string
    relationName: string
    relationPh: string
    endsTitle: string
    removeThird: string
    addThird: string
    endEntityAria: (rel: string | number, end: number) => string
    pickEntity: string
    missingEntity: (name: string) => string
    unnamedEntity: string
    endCardAria: (rel: string | number, end: number) => string
    relAttrs: (n: number) => string
    addRelAttr: string
    relAttrHint: string
    relAttrName: string
    delRelAttr: string
    delRelAttrAria: (name: string | number) => string
    actorN: (n: number) => string
    actorLinks: (n: number) => string
    delActor: string
    delActorAria: (name: string | number) => string
    name: string
    actorPh: string
    role: string
    rolePrimary: string
    roleSecondary: string
    useCaseN: (n: number) => string
    useCaseActors: (n: number) => string
    delUseCase: string
    delUseCaseAria: (name: string | number) => string
    delSeqParticipant: string
    delSeqParticipantAria: (name: string | number) => string
    delSeqMessage: string
    delSeqMessageAria: (n: number) => string
    moveSeqMessageUp: string
    moveSeqMessageDown: string
    moveSeqMessageUpAria: (n: number) => string
    moveSeqMessageDownAria: (n: number) => string
    useCaseName: string
    useCasePh: string
    linkN: (n: number) => string
    delLink: string
    delLinkAria: (n: number) => string
    pickActor: string
    pickUseCase: string
    unnamed: string
    depN: (n: number) => string
    delDep: string
    delDepAria: (n: number) => string
    depKind: string
    include: string
    extend: string
    generalize: string
    childUc: string
    parentUc: string
    baseUc: string
    includedUc: string
    extendingUc: string
    extendedUc: string
    searchTitle: string
    searchAria: string
    searchPh: string
    searchHint: string
    searchCount: (n: number) => string
    searchEmpty: string
    searchEntity: (n: number) => string
    searchEntityAttr: (name: string) => string
    searchRelation: (n: number) => string
    searchRelAttr: (name: string) => string
    reviewTitle: string
    reviewCurrent: string
    reviewRetry: string
    reviewOutdated: string
    reviewBusy: string
    reviewUnavailable: string
    reviewHints: string
    reviewClean: string
    reviewConfirm: string
    reviewEvidence: (q: string) => string
    kindResponsibility: string
    kindOmission: string
    kindDependency: string
  }
  describe: {
    titleEr: string
    titleUc: string
    titleSeq: string
    phaseLayout: string
    phaseGen: string
    complexWait: string
    notLogged: string
    phNextUc: string
    phNextSeq: string
    phSeq: string
    phNextEr: string
    phUc: string
    phEr: string
    tryExample: string
    chars: string
    writeFirst: string
    overLimit: string
    loginToGen: string
    replaceDraft: string
    genUcSpec: string
    genSeqSpec: string
    genErAuto: string
    loginThenGen: string
    genReplaceUc: string
    genReplaceSeq: string
    genReplaceEr: string
    genUc: string
    genSeq: string
    genEr: string
    starterLib: string
    starterShop: string
    starterHr: string
    starterTicket: string
    starterCampus: string
    starterLogin: string
    starterTextErLibrary: string
    starterTextErShop: string
    starterTextErHr: string
    starterTextUcLibrary: string
    starterTextUcTicket: string
    starterTextUcCampus: string
    starterTextSeqLogin: string
    starterTextSeqBorrow: string
    starterTextSeqPay: string
  }
  preview: {
    overviewEr: string
    overviewUc: string
    overviewSeq: string
    attrOf: (name: string) => string
    tabsAria: string
    conflictDrag: string
    routedOk: string
    pendingRatio: string
    pendingFormat: string
    pendingEditLayout: string
    pendingEditRelayout: string
    needRenderFirst: string
    dragUc: string
    dragEr: string
    dragSeq: string
    endAdjust: string
    startAdjust: string
    fitWindow: string
    zoomIn: string
    dragHintUc: string
    dragHintEr: string
    dragHintSeq: string
    dragAria: string
    moveEntity: (name: string) => string
    moveRelation: (name: string) => string
    moveMessage: (name: string) => string
    brokenTitle: string
    brokenHint: string
    emptyStart: string
    emptyNone: string
    emptyHintUc: string
    emptyHintSeq: string
    emptyHintEr: string
    readyLogin: string
    readyRender: string
    busyLayout: string
    busyGen: string
    soonUc: string
    soonSeq: string
    soonEr: string
    modelUc: string
    modelSeq: string
    modelEr: string
    footHint: (label: string) => string
    exportSettings: string
    format: string
    imageFormat: string
    nextFormat: string
    currentFormat: (f: string) => string
    changeFormat: (f: string) => string
    planarFail: string
    planarRefs: (n: number) => string
    planarOk: string
    planarConflicts: (n: number) => string
    planarBlocked: string
    downloadCurrent: string
    downloadAllCount: (n: number) => string
    figuresCount: (n: number, time: string) => string
    resetLayout: string
    applyRatio: string
  }
  auth: {
    loginTitle: string
    registerTitle: string
    registerSub: string
    username: string
    usernamePh: string
    email: string
    emailPh: string
    code: string
    codePh: string
    password: string
    passwordPh: string
    confirm: string
    confirmPh: string
    sendCode: string
    sending: string
    cooldown: (n: number) => string
    submitLogin: string
    submitRegister: string
    busy: string
    switchAskRegister: string
    switchAskLogin: string
    switchLogin: string
    switchRegister: string
    showPw: string
    hidePw: string
    weak: string
    medium: string
    strong: string
    nameHint: string
    pwHint: string
    errName: (limits: string) => string
    errEmail: string
    errCode: string
    errPassword: (limits: string) => string
    errConfirm: string
    errSendCode: string
    errRequest: string
    strengthHint: string
    strengthLabel: (label: string) => string
  }
  usage: {
    title: string
    lead: string
    periodToday: string
    period7d: string
    period30d: string
    periodAll: string
    periodAria: string
    windowConfirmed: string
    lifetimeConfirmed: string
    scrubbing: string
    scrubHint: string
    byChannel: string
    byChannelHint: string
    noModelLabel: string
    legacyChannel: string
    legacyHint: string
    splitReady: string
    updated: (time: string) => string
    refresh: string
    reading: string
    refreshFail: (when: string) => string
    last: string
    readFail: string
    readFailHint: string
    retry: string
    overview: string
    input: string
    output: string
    calls: (n: string) => string
    noCallsToday: string
    note: string
    recent: (d: number) => string
    recentAll: string
    missing: string
    emptyRecent: (d: number) => string
    emptyRecentAll: string
    emptyHint: string
    daily: string
    wideHint: string
    narrowHint: string
    date: string
    total: string
    requests: string
    today: string
    peakStory: (days: number, share: number) => string
    shareStory: (share: number) => string
    chartAria: (days: number) => string
    unreportedCalls: (n: string) => string
    pageTitle: string
  }
  client: {
    businessModel: string
    networkHint: string
    requestStopped: string
    assistantTurnTimeout: string
    assistantPlaneMissing: string
    assistantUnavailable: string
    assistantInvalidResult: string
    assistantInvalidEdits: string
    sessionReadFailed: string
    scheduleRequestFailed: string
    jobStreamConnectFailed: string
    jobFailed: string
    jobStreamEnded: string
    changesetTimeout: string
    changesetApplyFailed: string
    changesetInvalidDraft: string
    reviewUseCaseTimeout: string
    reviewUseCaseFixDraft: (detail: string) => string
    reviewUseCaseLogin: string
    reviewUseCaseUnavailable: string
    reviewUseCaseInvalid: string
    reviewSpecTimeout: string
    reviewSpecLogin: string
    reviewSpecUnavailable: string
    reviewSpecInvalid: string
    streamEmpty: string
    assistantExecFailed: string
    assistantStreamEnded: string
    renderTimeout: string
    generateTimeout: string
    renderMissingOverview: string
    layoutIncomplete: (detail: string) => string
    layoutConflictFallback: string
    loginRenderOrGen: (diagram: string) => string
    renderPayloadTooLarge: string
    renderPayloadTooLargeUc: string
    renderPayloadTooLargeSeq: string
    renderValidationWithDetail: (detail: string) => string
    renderValidationFieldsEr: string
    renderValidationFieldsUc: string
    renderValidationFieldsSeq: string
    renderValidationGeneric: (fields: string) => string
    renderBusy503: string
    renderTimeout504: string
    renderTimeout504Uc: string
    renderTimeout504Seq: string
    serverUnavailable: (status: number) => string
    backendLocalDown: (status: number) => string
    renderFailedWithDetail: (status: number, detail: string) => string
    renderFailedGeneric: (status: number) => string
    httpFailedWithDetail: (status: number, detail: string) => string
    httpFailed: (status: number) => string
    generateMissingEndpoint: (diagram: string) => string
    generateEmptySpec: (spec: string) => string
    generateNoApi404: string
    describeTooLong: string
    generateValidationWithDetail: (detail: string, max: number) => string
    generateValidationGeneric: (max: number) => string
    modelKeyRejected: string
    modelDisconnected: string
    generateFailed502: (detail: string) => string
    generateFailed502Generic: string
    generateFailed503: (detail: string) => string
    generateFailed503Generic: string
    generateFailed504: (detail: string) => string
    generateFailed504Generic: string
    generateFailedHttp: (status: number, detail: string) => string
    generateFailedHttpSimple: (status: number) => string
    generateFailedStatus: (status: number, detailSuffix: string) => string
    generateFailedStatusDetail: (detail: string) => string
    diagramEr: string
    diagramUc: string
    diagramFlow: string
    diagramSeq: string
    specEr: string
    specUc: string
    specFlow: string
    specSeq: string
    fontSimSun: string
    fontSimHei: string
    fontMsyh: string
    fontSimKai: string
    fontSimFang: string
  }
  api: {
    title: string
    pageTitle: string
    local: string
    cn: string
    intl: string
    all: string
    lead: string
    keyRetentionLabel: string
    keyRetentionDays7: string
    keyRetentionSession: string
    keyRetentionNone: string
    keyRetentionHint: string
    rolesAria: string
    rolesLabel: string
    rolesHint: string
    rolesFail: string
    roleDefault: string
    roleMain: string
    roleRoute: string
    roleSummary: string
    roleReview: string
    recommendRelay: string
    recommendRelayHint: string
    guide: string
    guideHide: string
    guideIntro: string
    guideStep1: string
    guideStep2: string
    guideStep3: string
    guideGatewayBefore: string
    guideGatewayAfter: string
    guideBackup: string
    refresh: string
    reading: string
    export: string
    import: string
    close: string
    noUrl: string
    readFail: string
    exportFail: string
    importFail: string
    saveFail: string
    switchFail: string
    deleteFail: string
    probeFail: string
    listFail: string
    confirmExportSecrets: string
    exportedSecrets: (n: number) => string
    exportedTemplate: (n: number) => string
    exportSecretsEmpty: string
    badJson: string
    confirmImportMerge: string
    confirmImportReplace: string
    importCancelled: string
    imported: (mode: 'merge' | 'replace', n: number) => string
    probeNeedUrl: string
    unnamedChannel: string
    savedConnected: string
    savedOnly: string
    activated: string
    confirmDelete: string
    deleted: string
    gatewayDown: string
    foundModels: (n: number) => string
    connectedNoModels: string
    listedModels: (n: number) => string
    listedEmpty: string
    probing: string
    probeOk: string
    probeBad: string
    canConnect: string
    wiring: string
    needLoginTitle: string
    needLoginHint: string
    goLogin: string
    activeAria: string
    connected: string
    wireIncomplete: string
    noModel: string
    genViaChannel: string
    fillKeyModel: string
    configuring: string
    pendingWire: string
    pickLeft: string
    filledOf3: (n: number) => string
    stepsHint: string
    needKey: string
    needModel: string
    keepFilling: string
    edit: string
    savedChannelsAria: string
    channelNodes: string
    quickNodes: string
    searchSavedPh: string
    searchSavedAria: string
    noSavedMatch: string
    noSavedMatchCustom: string
    noModelFilled: string
    wiringNow: string
    notReady: string
    connect: string
    deleteShort: string
    collapseNew: string
    addNode: string
    fromPreset: string
    searchPresetPh: string
    searchPresetAria: string
    scopesAria: string
    recall: (scope: string) => string
    backToNode: string
    noPresetMatch: string
    noPresetMatchCustom: string
    useDomain: string
    wireCustom: string
    customPagePathHint: (path: string) => string
    useOriginalPath: (url: string) => string
    customEndpointReady: (host: string) => string
    customPagePathReady: (path: string, base: string) => string
    customUrl: string
    editWire: string
    newWire: string
    createNew: string
    noNode: string
    waitUrl: string
    modelsShort: string
    preset: string
    name: string
    namePh: string
    kind: string
    kindOpenai: string
    required: string
    show: string
    hide: string
    getKey: string
    openSite: string
    modelId: string
    modelPh: string
    pull: string
    progressAria: string
    stepUrl: string
    stepModel: string
    fillFirst: string
    processing: string
    saveEdit: string
    saveConnect: string
    probingEllipsis: string
    probeGateway: string
    cancel: string
    modelsAria: string
    pickModel: string
    modelSearch: string
    modelSearchPh: string
    modelSearchEmpty: string
  }
  pageTitleWorkbench: string
  pageTitlePapers: string
  pageTitleLogin: string
  pageTitleRegister: string
  assistant: {
    brand: string
    subtitle: string
    panelAria: string
    close: string
    closeAria: string
    openAria: string
    dragHint: string
    tabsAria: string
    tabSkills: string
    tabChat: string
    tabReview: string
    tabRecords: string
    menuAria: string
    menuClose: string
    emptyTitle: string
    emptyHint: string
    emptyTitleWelcome: string
    emptyHintWelcome: string
    backToChat: string
    sessionList: string
    sessionNew: string
    sessionDelete: string
    sessionFork: string
    sessionSave: string
    jobInterrupted: string
    jobResume: string
    jobRunning: string
    jobWatch: string
    scheduleAria: string
    scheduleHint: string
    scheduleFail: string
    scheduleSkill: string
    scheduleNoSkill: string
    scheduleRepeat: string
    scheduleDaily: string
    scheduleWeekly: string
    scheduleHour: string
    scheduleAdd: string
    scheduleEmpty: string
    scheduleNextLabel: string
    schedulePaused: string
    scheduleDisable: string
    scheduleEnable: string
    scheduleDelete: string
    mcpHint: string
    mcpCreate: string
    mcpOnce: string
    mcpCopy: string
    mcpCopied: string
    mcpRevoke: string
    mcpPending: string
    mcpClientHint: string
    mcpClientEmpty: string
    mcpClientNeedAdmin: string
    mcpClientAdd: string
    mcpClientId: string
    mcpClientName: string
    mcpClientUrl: string
    mcpClientHeader: string
    mcpClientCommand: string
    mcpClientArgs: string
    mcpClientStdio: string
    mcpClientSave: string
    mcpClientRemove: string
    mcpClientFail: string
    tabPapers: string
    papersHint: string
    papersNeedLogin: string
    papersEmpty: string
    papersPick: string
    papersNew: string
    papersSave: string
    papersDownload: string
    papersDownloadDocx: string
    papersDelete: string
    papersDeleteConfirm: string
    papersDiscardConfirm: string
    papersSaveBeforeExport: string
    papersNetworkHint: string
    papersUntitled: string
    papersTitle: string
    papersBody: string
    papersOpFail: string
    papersOpFailStatus: (status: number) => string
    skillsHint: string
    skillsNeedLogin: string
    skillsImport: string
    skillsPickFile: string
    skillsNoFile: string
    skillsEmpty: string
    skillsStatusReady: string
    skillsStatusDisabled: string
    skillsStatusMissing: string
    skillsModeReview: string
    skillsModeAgent: string
    skillsModeGeneral: string
    skillsBadgeScripts: string
    skillsBadgeExec: string
    skillsUse: string
    skillsInstall: string
    skillsEnable: string
    skillsDisable: string
    skillsUninstall: string
    skillsKindMismatch: string
    skillsTooLarge: string
    skillsBadPackage: string
    skillsOpFail: string
    skillsOpFailStatus: (status: number) => string
    skillsOpFailRetry: string
    skillsRelogin: string
    skillAutoApplied: string
    enterWorkbench: string
    typing: string
    streamPreviewPending: string
    thinking: (seconds: number) => string
    thought: (seconds: number) => string
    quickAria: string
    showQuick: string
    hideQuick: string
    moreActions: string
    placeholder: string
    askAria: string
    send: string
    deepThink: string
    deepThinkAria: string
    thinkBudget: string
    thinkLow: string
    thinkMedium: string
    thinkHigh: string
    startDrawing: string
    goDescribe: string
    trySample: string
    loadSample: string
    workbench: string
    backHome: string
    greeting: string
    turnFailed: string
    bandLabel: {
      local_faq: string
      product_tool: string
      refuse: string
      open_review: string
      web_search: string
    }
    traceTopic: (topic: string) => string
    traceFollowUp: (topic: string) => string
    traceSource: (source: string) => string
    recordsHint: string
    recordsGuestHint: string
    recordsLoading: string
    recordsError: string
    recordsEmpty: string
    recordsCount: (n: number) => string
    recordCombined: string
    recordLoop: string
    recordOutcome: {
      ok: string
      warn: string
      fail: string
    }
    recordJustNow: string
    recordMinutesAgo: (n: number) => string
    recordHoursAgo: (n: number) => string
    recordTool: Record<string, string>
    recordStage: Record<string, string>
    recordStatus: Record<string, string>
    cardinalityProposal: (relation: string, target: string, previous: string, next: string) => string
    cardinalityAlreadySet: (target: string, card: string) => string
    cardinalityChooseRelation: string
    cardinalityChoice: (number: number, relation: string, target: string, previous: string) => string
    cardinalityOutdated: string
    cardinalityApplied: string
    cardinalityFailed: string
    cardinalityLogin: string
    cardinalityApply: string
    cardinalityCancel: string
    quick: string[]
    stop: string
    viewUsage: string
    editChooseTarget: string
    editConfirmTitle: string
    editConfirmRename: string
    editConfirmAddAttr: string
    editConfirmDeleteAttr: string
    editConfirmLink: string
    editConfirmNode: string
    editUndoCardinality: string
    editUndoRename: string
    editUndoAddAttr: string
    editUndoDeleteAttr: string
    editUndoLink: string
    editUndoNode: string
    editAppliedRename: string
    editAppliedAddAttr: string
    editAppliedDeleteAttr: string
    editAppliedLink: string
    editAppliedNode: string
    editUndone: string
    editStale: string
    editNotApplied: string
    editAdd: string
    sequenceParticipant: string
    sequenceMessage: string
    editActor: string
    editUseCase: string
    editEntity: string
    editRelation: string
    editAttribute: string
    editPrimary: string
    editSecondary: string
    editAutoLayout: string
    editLinkAdd: string
    editLinkDelete: string
    editDelete: string
    editPk: string
    editNormalAttr: string
    planTitle: string
    flowChangesetTitle: string
    flowChangesetConfirmAll: string
    flowChangesetAdd: string
    flowChangesetEdit: string
    flowChangesetDelete: string
    flowChangesetApply: (n: number) => string
    flowChangesetApplied: (n: number) => string
    flowChangesetDepends: string
    flowUndo: string
    flowReviewHint: string
    reviewAria: string
    localRules: string
    checking: string
    checkModel: string
    needEntities: string
    draftChanged: string
    structError: string
    structHint: string
    locate: string
    localOkLogin: string
    noFindings: string
    usecaseReviewTitle: string
    usecaseReviewOk: string
    usecaseReviewEmpty: string
    sequenceReviewTitle: string
    sequenceReviewOk: string
    sequenceReviewEmpty: string
    sequenceReviewHint: string
    welcomeReviewHint: string
    skillReviewAria: string
    skillReviewStale: string
    skillRecheck: string
    skillNoFindings: string
    skillIssue: string
    skillPending: string
    skillEvidenceDesc: string
    skillEvidenceDraft: string
    skillNoTarget: string
    skillLocate: (label: string) => string
    skillReviewFoot: string
    recordDuration: (ms: number) => string
  }
  flow: {
    couldNotSaveTheDraftLocally: string
    leaveApprovalSampleLoaded: string
    leaveApproval: string
    leaveSampleDescribe: string
    leaveSampleSubmit: string
    leaveSampleDecision: string
    leaveSampleArchive: string
    leaveSampleRevise: string
    leaveSampleYes: string
    leaveSampleNo: string
    layoutFailedRetry: string
    orderPayment: string
    userSubmitsAnOrderAndChooses: string
    flowchart: string
    flowchartSpecIsInvalid: string
    invalidFlowchartSpec: string
    flowchartSpecGenerated: string
    pngExportFailed: string
    generationFailed: string
    describeTheProcess: string
    eGEmployeeSubmitsARequest: string
    leaveSample: string
    generateFlowchartSpec: string
    replaceDraftWithANewDescription: string
    generateFlowchart: string
    regenerateFlowchart: string
    orAddNodesLinksManually: string
    eGLeaveApproval: string
    nodes: string
    newStep: string
    addNode: string
    addNodesOrLoadTheLeave: string
    type: string
    label: string
    links: string
    addLink: string
    needAtLeast2NodesTo: string
    connectNodesInProcessOrder: string
    from: string
    to: string
    guard: string
    eGYesNo: string
    font: string
    fontSize: string
    lineWidth: string
    previewTabs: string
    flowchart2: string
    dragNodesToAdjustEdgesReroute: string
    dragNodesOnReleasePositionsStay: string
    start: string
    process: string
    if: string
    describeAProcessOnTheLeft: string
    loadLeaveSample: string
    specReadyPreviewUpdatesAsYou: string
    modelIsArrangingNodesAndLinks: string
    localPreviewUpdatesLive: string
    nodeKinds: {
      start: string
      process: string
      decision: string
      end: string
    }
    countLabel: (nodes: number, links: number) => string
    sampleHint: (nodes: number, links: number) => string
    confirmReplaceSample: (count: string) => string
    confirmReplaceImported: (count: string) => string
    confirmReplaceGenerate: (count: string) => string
    exportedFile: (name: string) => string
    importedFile: (name: string) => string
    nodeNumber: (n: number) => string
    deleteNode: (label: string | number) => string
    linkNumber: (n: number) => string
    deleteLink: (n: number) => string
    limits: (nodes: number, edges: number, label: number) => string
  }
  papers: {
    draftPapersReviseOutlinesExportWord: string
    papersWorkbench: string
    library: string
    searchTitles: string
    searchPapers: string
    editorMode: string
    write: string
    split: string
    preview: string
    writeMarkdownHereCtrlCmdS: string
    unsavedChanges: string
    saved: string
    synced: string
    chars: string
    countOfTotal: (shown: number, total: number) => string
  }
  previewPanel: {
    enUs: string
    font: string
    fontSize: string
    fontSize9: string
    fontSize105: string
    fontSize12: string
    fontSize14: string
    fontSize16: string
    fontSize18: string
    lineWidth: string
    applyStyle: string
    layoutQualityUnknown: string
    applyEditsByLayingOutFirst: string
    exportCurrentPdf: string
    allPdf: string
  }
  shell: {
    rootMountMissing: string
    startupConnectFail: string
    localeZh: string
    localeZhHant: string
    localeJa: string
    localeEn: string
    flow: string
    describeAProcessEditAnExportable: string
    flowchartWorkbench: string
    language: string
  }
  compare: {
    compareVersions: string
    backToProject: string
    savedOnly: string
    loadingVersions: string
    changes: string
    noChanges: string
    added: string
    removed: string
    modified: string
    moved: string
    autoPosition: string
    backupProject: string
    importProject: string
    importAs: string
    importSuffix: string
    versionCount: string
    confirmImport: string
    cancelImport: string
    openImported: string
    backupFailed: string
    invalidBackup: string
    openVersion: string
    projectName: string
    saveVersion: string
    dirty: string
    projectFailed: string
    replacePreview: string
    capture: string
    confirmCapture: string
    captureFailed: string
    exportZip: string
    exporting: string
    skipped: string
    exportFailed: string
    partial: string
    needsReview: string
    recheck: string
    editFailed: string
    cancelSuggestion: string
    restoreSuggestion: string
    before: string
    after: string
    confirmEdit: string
    updated: string
    undo: string
    review: string
    reviewing: string
    conflict: string
    missing: string
    uncertain: string
    absent: string
    clear: string
    viewBrief: string
    extract: string
    extracting: string
    roles: string
    objects: string
    steps: string
    branches: string
    open: string
    title: string
    lead: string
    describe: string
    generate: string
    generating: string
    close: string
    needLogin: string
    goLogin: string
    confirmReplace: string
    empty: string
    openEditor: string
    failed: string
    stop: string
    draftLead: string
    drafts: string
    create: string
    placeholder: string
    noDraft: string
    pending: string
    layout: string
    retry: string
    regenerate: string
    single: string
    apply: string
    applied: string
    expand: string
    collapse: string
    stale: string
  }
}
