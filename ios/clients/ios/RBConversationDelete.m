#import "RBConversationDelete.h"

#if TARGET_OS_IOS
#import "RBChoiceSheet.h"
#import "RBConnection.h"
#import "RBHostAPI.h"
#import "RBLocalize.h"
#import "RBTheme.h"
#import <objc/runtime.h>
#endif

static NSString *RBConvNormalizeText(NSString *_Nullable value) {
  if (![value isKindOfClass:NSString.class]) return @"";
  NSArray<NSString *> *parts =
      [value componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  NSMutableArray<NSString *> *nonEmpty = [NSMutableArray array];
  for (NSString *p in parts) {
    if (p.length > 0) [nonEmpty addObject:p];
  }
  return [nonEmpty componentsJoinedByString:@" "];
}

static double RBConvParseTimestamp(id _Nullable val) {
  if ([val isKindOfClass:NSNumber.class]) {
    double d = ((NSNumber *)val).doubleValue;
    return d > 0 ? d : 0.0;
  }
  if ([val isKindOfClass:NSString.class]) {
    NSString *s = RBConvNormalizeText((NSString *)val);
    if (!s.length) return 0.0;
    NSScanner *scanner = [NSScanner scannerWithString:s];
    double num = 0.0;
    if ([scanner scanDouble:&num] && scanner.isAtEnd) {
      return num > 0 ? num : 0.0;
    }
    static NSISO8601DateFormatter *isoFmt;
    static NSISO8601DateFormatter *isoFracFmt;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      isoFmt = [NSISO8601DateFormatter new];
      isoFracFmt = [NSISO8601DateFormatter new];
      isoFracFmt.formatOptions = NSISO8601DateFormatWithInternetDateTime | NSISO8601DateFormatWithFractionalSeconds;
    });
    NSDate *dt = [isoFracFmt dateFromString:s] ?: [isoFmt dateFromString:s];
    if (dt) return dt.timeIntervalSince1970 * 1000.0;
  }
  return 0.0;
}

static BOOL RBConvBool(id _Nullable val) {
  return [val respondsToSelector:@selector(boolValue)] ? [val boolValue] : NO;
}

NSArray<NSDictionary *> *RBConversationParseAgents(id _Nullable response) {
  NSArray *raw = nil;
  if ([response isKindOfClass:NSArray.class]) {
    raw = (NSArray *)response;
  } else if ([response isKindOfClass:NSDictionary.class]) {
    id nested = ((NSDictionary *)response)[@"agents"];
    if ([nested isKindOfClass:NSArray.class]) raw = (NSArray *)nested;
  }
  if (!raw.count) return @[];

  NSMutableArray<NSDictionary *> *parsed = [NSMutableArray array];
  for (id item in raw) {
    if (![item isKindOfClass:NSDictionary.class]) continue;
    NSDictionary *dict = (NSDictionary *)item;
    NSString *agentId = RBConvNormalizeText(dict[@"id"]);
    if (!agentId.length) continue;
    if (RBConvBool(dict[@"isHiddenFromSidebar"])) continue;

    NSString *name = RBConvNormalizeText(dict[@"name"]);
    if (!name.length) name = RBConvNormalizeText(dict[@"title"]);
    if (!name.length) name = agentId;

    NSString *preview = RBConvNormalizeText(dict[@"lastMessagePreview"]);
    if (!preview.length) preview = RBConvNormalizeText(dict[@"description"]);
    if (!preview.length) preview = RBConvNormalizeText(dict[@"title"]);

    NSArray *members = [dict[@"memberIds"] isKindOfClass:NSArray.class] ? dict[@"memberIds"] : nil;
    BOOL isGroup = RBConvBool(dict[@"isGroup"]) || (members != nil && members.count > 0);
    double ts = MAX(RBConvParseTimestamp(dict[@"lastMessageAt"]),
                    MAX(RBConvParseTimestamp(dict[@"lastActivityAt"]),
                        RBConvParseTimestamp(dict[@"createdAt"])));

    [parsed addObject:@{
      @"id" : agentId,
      @"name" : name,
      @"preview" : preview ?: @"",
      @"isGroup" : @(isGroup),
      @"sortTs" : @(ts),
    }];
  }

  [parsed sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
    double ta = [a[@"sortTs"] doubleValue];
    double tb = [b[@"sortTs"] doubleValue];
    if (tb > ta) return NSOrderedDescending;
    if (tb < ta) return NSOrderedAscending;
    return NSOrderedSame;
  }];
  return parsed;
}

static NSString *RBConvStripEllipsis(NSString *s) {
  if ([s hasSuffix:@"\u2026"]) {
    return RBConvNormalizeText([s substringToIndex:s.length - 1]);
  }
  if ([s hasSuffix:@"..."]) {
    return RBConvNormalizeText([s substringToIndex:s.length - 3]);
  }
  return s;
}

static NSDictionary *_Nullable RBConvDisambiguateByPreview(NSArray<NSDictionary *> *candidates,
                                                           NSString *preview) {
  NSString *clean = RBConvStripEllipsis(preview).lowercaseString;
  if (clean.length < 2) return nil;
  NSDictionary *match = nil;
  for (NSDictionary *entry in candidates) {
    NSString *candPrev = [entry[@"preview"] isKindOfClass:NSString.class]
        ? ((NSString *)entry[@"preview"]).lowercaseString : @"";
    if (!candPrev.length) continue;
    if ([candPrev containsString:clean] || [clean containsString:candPrev]) {
      if (match != nil) return nil;
      match = entry;
    }
  }
  return match;
}

NSDictionary *_Nullable RBConversationMatchAgent(NSArray<NSDictionary *> *agents,
                                                 NSString *_Nullable rowTitle,
                                                 NSString *_Nullable rowPreview,
                                                 NSString *_Nullable testIdHint) {
  if (!agents.count) return nil;
  NSString *hint = RBConvNormalizeText(testIdHint);
  if (hint.length) {
    for (NSDictionary *entry in agents) {
      NSString *agentId = entry[@"id"];
      if (agentId.length && ([hint isEqualToString:agentId] || [hint containsString:agentId])) {
        return entry;
      }
    }
  }

  NSString *title = RBConvNormalizeText(rowTitle);
  if (!title.length) return nil;
  NSString *preview = RBConvNormalizeText(rowPreview);

  NSMutableArray<NSDictionary *> *exact = [NSMutableArray array];
  for (NSDictionary *entry in agents) {
    if ([RBConvNormalizeText(entry[@"name"]) isEqualToString:title]) {
      [exact addObject:entry];
    }
  }
  if (exact.count == 1) return exact.firstObject;
  if (exact.count > 1) return RBConvDisambiguateByPreview(exact, preview);

  NSString *lowTitle = title.lowercaseString;
  NSMutableArray<NSDictionary *> *caseMatches = [NSMutableArray array];
  for (NSDictionary *entry in agents) {
    if ([RBConvNormalizeText(entry[@"name"]).lowercaseString isEqualToString:lowTitle]) {
      [caseMatches addObject:entry];
    }
  }
  if (caseMatches.count == 1) return caseMatches.firstObject;
  if (caseMatches.count > 1) return RBConvDisambiguateByPreview(caseMatches, preview);

  NSString *stripped = RBConvStripEllipsis(title);
  if (stripped.length >= 2) {
    NSString *lowPrefix = stripped.lowercaseString;
    NSMutableArray<NSDictionary *> *prefixMatches = [NSMutableArray array];
    for (NSDictionary *entry in agents) {
      NSString *lowName = RBConvNormalizeText(entry[@"name"]).lowercaseString;
      if ([lowName hasPrefix:lowPrefix]) [prefixMatches addObject:entry];
    }
    if (prefixMatches.count == 1) return prefixMatches.firstObject;
    if (prefixMatches.count > 1) return RBConvDisambiguateByPreview(prefixMatches, preview);
  }
  return nil;
}

#if TARGET_OS_IOS

static char RBConversationGestureKey;
static NSArray<NSDictionary *> *RBCachedAgents;
static NSTimeInterval RBCachedAgentsTime = 0.0;

static void RBInvalidateConversationCache(void) {
  RBCachedAgents = nil;
  RBCachedAgentsTime = 0.0;
}

static BOOL RBConvLooksLikeShortTimeOrCount(NSString *s) {
  if (!s.length) return YES;
  NSCharacterSet *digits = NSCharacterSet.decimalDigitCharacterSet;
  if (s.length <= 3 && [s stringByTrimmingCharactersInSet:digits].length == 0) return YES;
  if (s.length <= 8 && [s containsString:@":"] &&
      [[s stringByReplacingOccurrencesOfString:@":" withString:@""]
          stringByTrimmingCharactersInSet:digits].length == 0) {
    return YES;
  }
  return NO;
}

@interface RBConvTextItem : NSObject
@property(nonatomic, copy) NSString *text;
@property(nonatomic, assign) CGRect rectInWindow;
@end

@implementation RBConvTextItem
@end

static void RBConvCollectTexts(UIView *view, UIWindow *window, NSMutableArray<RBConvTextItem *> *out, NSUInteger depth) {
  if (!view || view.hidden || view.alpha < 0.01 || depth > 10 || out.count >= 32) return;
  NSString *text = nil;
  if ([view isKindOfClass:UILabel.class]) {
    text = RBConvNormalizeText(((UILabel *)view).text);
  } else if (view.subviews.count == 0 && view.bounds.size.height <= 64.0) {
    text = RBConvNormalizeText(view.accessibilityLabel);
  }
  if (text.length) {
    RBConvTextItem *item = [RBConvTextItem new];
    item.text = text;
    item.rectInWindow = [view convertRect:view.bounds toView:window];
    [out addObject:item];
  }
  for (UIView *child in view.subviews) {
    RBConvCollectTexts(child, window, out, depth + 1);
  }
}

static BOOL RBConvSubtreeHasClassOrMarkers(UIView *root, UIWindow *window, BOOL *hasNewChatOut,
                                           BOOL *hasComposerOut, BOOL *hasOverlayMarkerOut, NSUInteger depth) {
  if (!root || root.hidden || root.alpha < 0.01 || depth > 22) return NO;
  if (root.tag == 731995 || [root.accessibilityIdentifier isEqualToString:@"rokbot.new-chat"]) {
    CGRect r = [root convertRect:root.bounds toView:window];
    if (r.origin.y < 140.0 && r.size.width <= 96.0 && r.size.height <= 96.0) {
      *hasNewChatOut = YES;
    }
  }
  if ([root isKindOfClass:UITextView.class] && root.bounds.size.width >= 120.0 && root.bounds.size.height >= 24.0) {
    CGRect r = [root convertRect:root.bounds toView:window];
    if (r.origin.y > window.bounds.size.height * 0.25) {
      *hasComposerOut = YES;
      return YES;
    }
  }
  NSString *raw = nil;
  if ([root isKindOfClass:UILabel.class]) {
    raw = ((UILabel *)root).text;
  } else if (root.bounds.size.height <= 120.0 && root.subviews.count <= 8) {
    raw = root.accessibilityLabel;
  }
  if (raw.length && raw.length <= 64) {
    NSString *trimmed = RBConvNormalizeText(raw);
    NSString *low = trimmed.lowercaseString;
    if ([trimmed isEqualToString:@"外观"] || [trimmed isEqualToString:@"外觀"] ||
        [low isEqualToString:@"appearance"] || [trimmed isEqualToString:@"软件更新"] ||
        [trimmed isEqualToString:@"应用更新"] || [low isEqualToString:@"app updates"] ||
        [low isEqualToString:@"software update"] || [trimmed isEqualToString:@"退出登录"] ||
        [low isEqualToString:@"sign out"] || [trimmed isEqualToString:@"定时任务"] ||
        [low isEqualToString:@"routines"] || [trimmed isEqualToString:@"上下文窗口"] ||
        [low isEqualToString:@"context window"]) {
      *hasOverlayMarkerOut = YES;
      return YES;
    }
  }
  for (UIView *child in root.subviews) {
    if (RBConvSubtreeHasClassOrMarkers(child, window, hasNewChatOut, hasComposerOut, hasOverlayMarkerOut, depth + 1)) {
      return YES;
    }
  }
  return NO;
}

static BOOL RBConvIsBotsListActive(UIWindow *window) {
  if (!window || !RBConnection.shared.isPaired) return NO;
  UIViewController *top = RBTopController();
  if (!top) return NO;
  if (top.presentedViewController && !top.presentedViewController.isBeingDismissed) return NO;
  BOOL hasNewChat = NO, hasComposer = NO, hasMarker = NO;
  RBConvSubtreeHasClassOrMarkers(window, window, &hasNewChat, &hasComposer, &hasMarker, 0);
  return hasNewChat && !hasComposer && !hasMarker;
}

static UIView *_Nullable RBConvFindRowForTouchView(UIView *touched, UIWindow *window) {
  if (!touched || !window) return nil;
  UIScrollView *enclosingScroll = nil;
  for (UIView *v = touched; v && v != window; v = v.superview) {
    if ([v isKindOfClass:UIScrollView.class]) {
      UIScrollView *sv = (UIScrollView *)v;
      if (sv.bounds.size.height >= 180.0 && sv.bounds.size.width >= 200.0) {
        enclosingScroll = sv;
        break;
      }
    }
  }
  if (!enclosingScroll) return nil;

  UIView *candidate = nil;
  for (UIView *v = touched; v && v != enclosingScroll; v = v.superview) {
    if (v.hidden || v.alpha < 0.01) continue;
    CGRect r = [v convertRect:v.bounds toView:window];
    if (r.origin.y >= 64.0 && r.size.width >= 80.0 && r.size.height >= 48.0 && r.size.height <= 180.0) {
      candidate = v;
    }
  }
  if (!candidate) return nil;
  NSMutableArray<RBConvTextItem *> *texts = [NSMutableArray array];
  RBConvCollectTexts(candidate, window, texts, 0);
  return texts.count > 0 ? candidate : nil;
}

@interface RBConversationMultiDeleteController : UIViewController
    <UITableViewDataSource, UITableViewDelegate, UISearchBarDelegate>
@property(nonatomic, copy) NSArray<NSDictionary *> *allAgents;
@property(nonatomic, strong) NSMutableOrderedSet<NSString *> *selectedIds;
@property(nonatomic, copy) NSString *filterQuery;
@property(nonatomic, strong) UITableView *tableView;
@property(nonatomic, strong) UIBarButtonItem *selectAllItem;
@property(nonatomic, strong) UILabel *countLabel;
@property(nonatomic, strong) UIButton *deleteButton;
@property(nonatomic, assign) BOOL busy;
@end

@implementation RBConversationMultiDeleteController

- (instancetype)initWithAgents:(NSArray<NSDictionary *> *)agents preselectedId:(NSString *_Nullable)preselectedId {
  self = [super initWithNibName:nil bundle:nil];
  if (self) {
    _allAgents = [agents copy] ?: @[];
    _selectedIds = [NSMutableOrderedSet orderedSet];
    if (preselectedId.length) [_selectedIds addObject:preselectedId];
    _filterQuery = @"";
  }
  return self;
}

- (NSArray<NSDictionary *> *)visibleAgents {
  if (!self.filterQuery.length) return self.allAgents;
  NSString *q = self.filterQuery.lowercaseString;
  NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
  for (NSDictionary *entry in self.allAgents) {
    NSString *name = [entry[@"name"] isKindOfClass:NSString.class] ? ((NSString *)entry[@"name"]).lowercaseString : @"";
    NSString *prev = [entry[@"preview"] isKindOfClass:NSString.class] ? ((NSString *)entry[@"preview"]).lowercaseString : @"";
    if ([name containsString:q] || [prev containsString:q]) [out addObject:entry];
  }
  return out;
}

- (void)viewDidLoad {
  [super viewDidLoad];
  self.view.backgroundColor = RBThemeChrome();
  self.title = RBL(@"选择要删除的对话", @"Select Conversations");

  UIBarButtonItem *cancel = [[UIBarButtonItem alloc] initWithTitle:RBL(@"取消", @"Cancel")
                                                             style:UIBarButtonItemStylePlain
                                                            target:self
                                                            action:@selector(closeTapped)];
  self.selectAllItem = [[UIBarButtonItem alloc] initWithTitle:RBL(@"全选", @"Select All")
                                                        style:UIBarButtonItemStylePlain
                                                       target:self
                                                       action:@selector(toggleSelectAllTapped)];
  self.navigationItem.leftBarButtonItem = cancel;
  self.navigationItem.rightBarButtonItem = self.selectAllItem;

  UITableView *table = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStyleInsetGrouped];
  table.translatesAutoresizingMaskIntoConstraints = NO;
  table.backgroundColor = RBThemeChrome();
  table.separatorColor = RBThemeBorder();
  table.dataSource = self;
  table.delegate = self;
  self.tableView = table;

  if (self.allAgents.count > 6) {
    UISearchBar *search = [[UISearchBar alloc] initWithFrame:CGRectMake(0, 0, 320, 52)];
    search.searchBarStyle = UISearchBarStyleMinimal;
    search.placeholder = RBL(@"搜索对话", @"Search conversations");
    search.delegate = self;
    table.tableHeaderView = search;
  }

  UIView *footer = [UIView new];
  footer.translatesAutoresizingMaskIntoConstraints = NO;
  footer.backgroundColor = RBThemeElevated();

  UIView *hairline = [UIView new];
  hairline.translatesAutoresizingMaskIntoConstraints = NO;
  hairline.backgroundColor = RBThemeBorder();
  [footer addSubview:hairline];

  UILabel *countLbl = [UILabel new];
  countLbl.translatesAutoresizingMaskIntoConstraints = NO;
  countLbl.font = RBThemeFont(14, UIFontWeightMedium);
  countLbl.textColor = RBThemeTextSecondary();
  self.countLabel = countLbl;
  [footer addSubview:countLbl];

  UIButton *delBtn = [UIButton buttonWithType:UIButtonTypeSystem];
  delBtn.translatesAutoresizingMaskIntoConstraints = NO;
  delBtn.layer.cornerRadius = 18;
  delBtn.titleLabel.font = RBThemeFont(15, UIFontWeightSemibold);
  delBtn.contentEdgeInsets = UIEdgeInsetsMake(9, 18, 9, 18);
  delBtn.backgroundColor = RBThemeDanger();
  [delBtn setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
  [delBtn addTarget:self action:@selector(deleteTapped) forControlEvents:UIControlEventTouchUpInside];
  self.deleteButton = delBtn;
  [footer addSubview:delBtn];

  [self.view addSubview:table];
  [self.view addSubview:footer];

  UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
  [NSLayoutConstraint activateConstraints:@[
    [table.topAnchor constraintEqualToAnchor:self.view.topAnchor],
    [table.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
    [table.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
    [table.bottomAnchor constraintEqualToAnchor:footer.topAnchor],

    [footer.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
    [footer.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
    [footer.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],

    [hairline.topAnchor constraintEqualToAnchor:footer.topAnchor],
    [hairline.leadingAnchor constraintEqualToAnchor:footer.leadingAnchor],
    [hairline.trailingAnchor constraintEqualToAnchor:footer.trailingAnchor],
    [hairline.heightAnchor constraintEqualToConstant:1.0 / UIScreen.mainScreen.scale],

    [countLbl.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:20],
    [countLbl.centerYAnchor constraintEqualToAnchor:delBtn.centerYAnchor],
    [countLbl.trailingAnchor constraintLessThanOrEqualToAnchor:delBtn.leadingAnchor constant:-12],

    [delBtn.topAnchor constraintEqualToAnchor:footer.topAnchor constant:12],
    [delBtn.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-20],
    [delBtn.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor constant:-12],
    [delBtn.heightAnchor constraintGreaterThanOrEqualToConstant:38],
  ]];

  [self updateFooter];
}

- (void)closeTapped {
  if (!self.busy) [self dismissViewControllerAnimated:YES completion:nil];
}

- (void)toggleSelectAllTapped {
  if (self.busy) return;
  NSArray<NSDictionary *> *vis = [self visibleAgents];
  BOOL allSelected = vis.count > 0;
  for (NSDictionary *entry in vis) {
    if (![self.selectedIds containsObject:entry[@"id"]]) {
      allSelected = NO;
      break;
    }
  }
  if (allSelected) {
    for (NSDictionary *entry in vis) [self.selectedIds removeObject:entry[@"id"]];
  } else {
    for (NSDictionary *entry in vis) [self.selectedIds addObject:entry[@"id"]];
  }
  [self.tableView reloadData];
  [self updateFooter];
}

- (void)updateFooter {
  NSUInteger n = self.selectedIds.count;
  self.countLabel.text = RBIsChinese()
      ? [NSString stringWithFormat:@"已选 %lu 个对话", (unsigned long)n]
      : [NSString stringWithFormat:@"%lu selected", (unsigned long)n];
  NSString *btnTitle = n > 0
      ? (RBIsChinese() ? [NSString stringWithFormat:@"删除 (%lu)", (unsigned long)n]
                       : [NSString stringWithFormat:@"Delete (%lu)", (unsigned long)n])
      : RBL(@"删除", @"Delete");
  [self.deleteButton setTitle:btnTitle forState:UIControlStateNormal];
  self.deleteButton.enabled = (n > 0 && !self.busy);
  self.deleteButton.alpha = (n > 0 && !self.busy) ? 1.0 : 0.45;

  NSArray<NSDictionary *> *vis = [self visibleAgents];
  BOOL allSelected = vis.count > 0;
  for (NSDictionary *entry in vis) {
    if (![self.selectedIds containsObject:entry[@"id"]]) {
      allSelected = NO;
      break;
    }
  }
  self.selectAllItem.title = allSelected ? RBL(@"取消全选", @"Deselect All") : RBL(@"全选", @"Select All");
}

- (void)deleteTapped {
  if (self.busy || self.selectedIds.count == 0) return;
  NSArray<NSString *> *ids = self.selectedIds.array;
  NSUInteger n = ids.count;
  NSString *title = (n == 1)
      ? RBL(@"删除已选对话？", @"Delete selected conversation?")
      : (RBIsChinese() ? [NSString stringWithFormat:@"删除已选的 %lu 个对话？", (unsigned long)n]
                       : [NSString stringWithFormat:@"Delete %lu conversations?", (unsigned long)n]);
  UIAlertController *alert = [UIAlertController alertControllerWithTitle:title
                                                                 message:RBL(@"所选对话及其聊天记录将被永久删除，此操作无法撤销。",
                                                                             @"Selected conversations and their chat history will be permanently deleted. This cannot be undone.")
                                                          preferredStyle:UIAlertControllerStyleAlert];
  [alert addAction:[UIAlertAction actionWithTitle:RBL(@"取消", @"Cancel") style:UIAlertActionStyleCancel handler:nil]];
  __weak typeof(self) weakSelf = self;
  [alert addAction:[UIAlertAction actionWithTitle:RBL(@"删除", @"Delete") style:UIAlertActionStyleDestructive handler:^(UIAlertAction *a) {
    [weakSelf executeDeleteIds:ids];
  }]];
  [self presentViewController:alert animated:YES completion:nil];
}

- (void)executeDeleteIds:(NSArray<NSString *> *)ids {
  self.busy = YES;
  [self updateFooter];
  [self.deleteButton setTitle:RBL(@"正在删除…", @"Deleting…") forState:UIControlStateNormal];

  __weak typeof(self) weakSelf = self;
  RBHostRequest(@"POST", @"/api/deleteAgents", @{ @"ids" : ids }, 30, ^(NSInteger status, id json, NSError *error) {
    RBConversationMultiDeleteController *strongSelf = weakSelf;
    if (!strongSelf) return;
    strongSelf.busy = NO;
    if (!error && status >= 200 && status < 300) {
      RBInvalidateConversationCache();
      [strongSelf dismissViewControllerAnimated:YES completion:nil];
      return;
    }
    [strongSelf updateFooter];
    NSString *msg = RBHostErrorMessage(json, error, status);
    UIAlertController *errAlert = [UIAlertController alertControllerWithTitle:RBL(@"删除失败", @"Delete Failed")
                                                                    message:msg.length ? msg : RBL(@"请稍后重试。", @"Please try again.")
                                                             preferredStyle:UIAlertControllerStyleAlert];
    [errAlert addAction:[UIAlertAction actionWithTitle:RBL(@"好", @"OK") style:UIAlertActionStyleDefault handler:nil]];
    [strongSelf presentViewController:errAlert animated:YES completion:nil];
  });
}

#pragma mark - UISearchBarDelegate

- (void)searchBar:(UISearchBar *)searchBar textDidChange:(NSString *)searchText {
  self.filterQuery = RBConvNormalizeText(searchText);
  [self.tableView reloadData];
  [self updateFooter];
}

#pragma mark - UITableViewDataSource & Delegate

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
  return [self visibleAgents].count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
  static NSString *const reuseId = @"rb_conv_del_cell";
  UITableViewCell *cell = [tableView dequeueReusableCellWithIdentifier:reuseId];
  if (!cell) {
    cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:reuseId];
  }
  NSArray<NSDictionary *> *vis = [self visibleAgents];
  NSDictionary *entry = vis[(NSUInteger)indexPath.row];
  BOOL checked = [self.selectedIds containsObject:entry[@"id"]];
  BOOL isGroup = [entry[@"isGroup"] boolValue];
  NSString *name = entry[@"name"] ?: @"";
  NSString *preview = entry[@"preview"] ?: @"";

  cell.backgroundColor = RBThemeElevated();
  cell.selectionStyle = UITableViewCellSelectionStyleDefault;
  cell.textLabel.text = isGroup ? [NSString stringWithFormat:@"%@  ·  %@", name, RBL(@"群组", @"Group")] : name;
  cell.textLabel.font = RBThemeFont(16, UIFontWeightMedium);
  cell.textLabel.textColor = RBThemeTextPrimary();
  cell.detailTextLabel.text = preview.length ? preview : nil;
  cell.detailTextLabel.font = RBThemeFont(13, UIFontWeightRegular);
  cell.detailTextLabel.textColor = RBThemeTextSecondary();

  UIImageView *checkView = [[UIImageView alloc] initWithFrame:CGRectMake(0, 0, 22, 22)];
  checkView.contentMode = UIViewContentModeCenter;
  if (checked) {
    checkView.backgroundColor = RBThemeDanger();
    checkView.layer.cornerRadius = 11;
    checkView.layer.borderWidth = 0;
    checkView.image = RBGlyphImage(RBGlyphCheck, 13, 2.2);
    checkView.tintColor = UIColor.whiteColor;
  } else {
    checkView.backgroundColor = UIColor.clearColor;
    checkView.layer.cornerRadius = 11;
    checkView.layer.borderWidth = 1.5;
    checkView.layer.borderColor = RBThemeTextMuted().CGColor;
    checkView.image = nil;
  }
  cell.accessoryView = checkView;
  return cell;
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
  [tableView deselectRowAtIndexPath:indexPath animated:YES];
  if (self.busy) return;
  NSArray<NSDictionary *> *vis = [self visibleAgents];
  NSDictionary *entry = vis[(NSUInteger)indexPath.row];
  NSString *agentId = entry[@"id"];
  if ([self.selectedIds containsObject:agentId]) {
    [self.selectedIds removeObject:agentId];
  } else {
    [self.selectedIds addObject:agentId];
  }
  [tableView reloadRowsAtIndexPaths:@[indexPath] withRowAnimation:UITableViewRowAnimationNone];
  [self updateFooter];
}

@end

static void RBConfirmAndDeleteSingleAgent(UIViewController *presenter, NSDictionary *entry) {
  NSString *agentId = entry[@"id"];
  NSString *name = entry[@"name"] ?: @"";
  if (!agentId.length || !presenter) return;
  NSString *title = RBIsChinese()
      ? [NSString stringWithFormat:@"删除“%@”？", name]
      : [NSString stringWithFormat:@"Delete “%@”?", name];
  UIAlertController *alert = [UIAlertController alertControllerWithTitle:title
                                                                 message:RBL(@"该对话及其聊天记录将被永久删除，此操作无法撤销。",
                                                                             @"This conversation and its history will be permanently deleted. This cannot be undone.")
                                                          preferredStyle:UIAlertControllerStyleAlert];
  [alert addAction:[UIAlertAction actionWithTitle:RBL(@"取消", @"Cancel") style:UIAlertActionStyleCancel handler:nil]];
  [alert addAction:[UIAlertAction actionWithTitle:RBL(@"删除", @"Delete") style:UIAlertActionStyleDestructive handler:^(UIAlertAction *a) {
    RBHostRequest(@"POST", @"/api/deleteAgents", @{ @"ids" : @[agentId] }, 30, ^(NSInteger status, id json, NSError *error) {
      if (!error && status >= 200 && status < 300) {
        RBInvalidateConversationCache();
        return;
      }
      UIViewController *top = RBTopController();
      if (!top || [top isKindOfClass:UIAlertController.class]) return;
      NSString *msg = RBHostErrorMessage(json, error, status);
      UIAlertController *err = [UIAlertController alertControllerWithTitle:RBL(@"删除失败", @"Delete Failed")
                                                                   message:msg.length ? msg : RBL(@"请稍后重试。", @"Please try again.")
                                                            preferredStyle:UIAlertControllerStyleAlert];
      [err addAction:[UIAlertAction actionWithTitle:RBL(@"好", @"OK") style:UIAlertActionStyleDefault handler:nil]];
      [top presentViewController:err animated:YES completion:nil];
    });
  }]];
  [presenter presentViewController:alert animated:YES completion:nil];
}

static void RBPresentConversationActions(NSArray<NSDictionary *> *agents,
                                         NSString *rowTitle,
                                         NSString *rowPreview,
                                         NSString *testIdHint) {
  UIViewController *top = RBTopController();
  if (!top || top.presentedViewController || [top isKindOfClass:UIAlertController.class]) return;
  NSDictionary *matched = RBConversationMatchAgent(agents, rowTitle, rowPreview, testIdHint);
  if (!matched) {
    RBConversationMultiDeleteController *vc = [[RBConversationMultiDeleteController alloc] initWithAgents:agents preselectedId:nil];
    UINavigationController *nav = [[UINavigationController alloc] initWithRootViewController:vc];
    [top presentViewController:nav animated:YES completion:nil];
    return;
  }

  RBChoiceOption *delOpt = [RBChoiceOption optionWithValue:@"delete"
                                                     title:RBL(@"删除对话", @"Delete conversation")
                                                  subtitle:RBL(@"永久删除该对话及聊天记录", @"Permanently delete this conversation and history")];
  delOpt.destructive = YES;
  RBChoiceOption *multiOpt = [RBChoiceOption optionWithValue:@"multi"
                                                       title:RBL(@"多选删除", @"Select to delete")
                                                    subtitle:RBL(@"选择多个对话批量删除", @"Select multiple conversations to delete")];

  NSString *sheetTitle = matched[@"name"] ?: RBL(@"对话操作", @"Conversation");
  RBChoiceSheet *sheet = [RBChoiceSheet sheetWithTitle:sheetTitle
                                               message:nil
                                               options:@[delOpt, multiOpt]
                                              selected:nil
                                              onSelect:^(RBChoiceOption *option) {
                                                UIViewController *presenter = RBTopController();
                                                if ([option.value isEqualToString:@"delete"]) {
                                                  RBConfirmAndDeleteSingleAgent(presenter, matched);
                                                } else if ([option.value isEqualToString:@"multi"]) {
                                                  RBConversationMultiDeleteController *vc =
                                                      [[RBConversationMultiDeleteController alloc] initWithAgents:agents
                                                                                                    preselectedId:matched[@"id"]];
                                                  UINavigationController *nav = [[UINavigationController alloc] initWithRootViewController:vc];
                                                  [presenter presentViewController:nav animated:YES completion:nil];
                                                }
                                              }];
  [sheet presentFrom:top];
}

@interface RBConversationDeleteHandler : NSObject <UIGestureRecognizerDelegate>
@property(nonatomic, weak) UIView *pendingRow;
@end

@implementation RBConversationDeleteHandler

+ (instancetype)shared {
  static RBConversationDeleteHandler *handler;
  static dispatch_once_t once;
  dispatch_once(&once, ^{ handler = [self new]; });
  return handler;
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer shouldReceiveTouch:(UITouch *)touch {
  UIWindow *window = [gestureRecognizer.view isKindOfClass:UIWindow.class]
      ? (UIWindow *)gestureRecognizer.view : touch.window;
  if (!RBConvIsBotsListActive(window)) {
    self.pendingRow = nil;
    return NO;
  }
  UIView *row = RBConvFindRowForTouchView(touch.view, window);
  self.pendingRow = row;
  return row != nil;
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer
shouldRecognizeSimultaneouslyWithGestureRecognizer:(UIGestureRecognizer *)otherGestureRecognizer {
  return YES;
}

- (void)handleLongPress:(UILongPressGestureRecognizer *)recognizer {
  if (recognizer.state != UIGestureRecognizerStateBegan) return;
  UIWindow *window = [recognizer.view isKindOfClass:UIWindow.class]
      ? (UIWindow *)recognizer.view : recognizer.view.window;
  UIView *row = self.pendingRow;
  self.pendingRow = nil;
  if (!row || !window || !RBConvIsBotsListActive(window)) return;

  NSMutableArray<RBConvTextItem *> *texts = [NSMutableArray array];
  RBConvCollectTexts(row, window, texts, 0);
  if (!texts.count) return;

  [texts sortUsingComparator:^NSComparisonResult(RBConvTextItem *a, RBConvTextItem *b) {
    if (fabs(a.rectInWindow.origin.y - b.rectInWindow.origin.y) > 4.0) {
      return a.rectInWindow.origin.y < b.rectInWindow.origin.y ? NSOrderedAscending : NSOrderedDescending;
    }
    return a.rectInWindow.origin.x < b.rectInWindow.origin.x ? NSOrderedAscending : NSOrderedDescending;
  }];

  CGRect rowRect = [row convertRect:row.bounds toView:window];
  CGFloat titleLimitX = CGRectGetMinX(rowRect) + rowRect.size.width * 0.76;
  RBConvTextItem *titleItem = nil;
  for (RBConvTextItem *item in texts) {
    if (item.rectInWindow.origin.x <= titleLimitX && !RBConvLooksLikeShortTimeOrCount(item.text)) {
      titleItem = item;
      break;
    }
  }
  if (!titleItem) titleItem = texts.firstObject;
  NSString *rowTitle = titleItem.text ?: @"";
  NSString *rowPreview = @"";
  for (RBConvTextItem *item in texts) {
    if (item == titleItem) continue;
    if (item.rectInWindow.origin.y >= titleItem.rectInWindow.origin.y &&
        ![item.text isEqualToString:rowTitle] &&
        !RBConvLooksLikeShortTimeOrCount(item.text)) {
      rowPreview = item.text;
      break;
    }
  }
  NSString *testIdHint = row.accessibilityIdentifier ?: @"";

  UIImpactFeedbackGenerator *haptic = [[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleMedium];
  [haptic impactOccurred];

  NSTimeInterval now = NSDate.date.timeIntervalSince1970;
  if (RBCachedAgents.count > 0 && (now - RBCachedAgentsTime) < 15.0) {
    RBPresentConversationActions(RBCachedAgents, rowTitle, rowPreview, testIdHint);
    return;
  }

  RBHostRequest(@"POST", @"/api/listAgents", @{}, 20, ^(NSInteger status, id json, NSError *error) {
    if (error || status < 200 || status >= 300) {
      if (RBCachedAgents.count > 0) {
        RBPresentConversationActions(RBCachedAgents, rowTitle, rowPreview, testIdHint);
      }
      return;
    }
    NSArray<NSDictionary *> *agents = RBConversationParseAgents(json);
    if (!agents.count) return;
    RBCachedAgents = agents;
    RBCachedAgentsTime = NSDate.date.timeIntervalSince1970;
    RBPresentConversationActions(agents, rowTitle, rowPreview, testIdHint);
  });
}

@end

void RBEnsureConversationDeleteOnWindow(UIWindow *_Nullable window) {
  if (!window || !RBConnection.shared.isPaired) return;
  if (objc_getAssociatedObject(window, &RBConversationGestureKey)) return;
  UILongPressGestureRecognizer *lp = [[UILongPressGestureRecognizer alloc]
      initWithTarget:[RBConversationDeleteHandler shared]
              action:@selector(handleLongPress:)];
  lp.minimumPressDuration = 0.48;
  lp.allowableMovement = 12.0;
  lp.cancelsTouchesInView = YES;
  lp.delegate = [RBConversationDeleteHandler shared];
  [window addGestureRecognizer:lp];
  objc_setAssociatedObject(window, &RBConversationGestureKey, lp, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

#endif // TARGET_OS_IOS
