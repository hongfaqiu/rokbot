#import "RBMessageDelete.h"
#import <TargetConditionals.h>

NSString *RBMessageDeleteSafeStr(id value) {
  if (![value isKindOfClass:NSString.class]) return @"";
  NSString *trimmed = [(NSString *)value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (!trimmed.length || [trimmed isEqualToString:@"null"] || [trimmed isEqualToString:@"undefined"]) {
    return @"";
  }
  return trimmed;
}

static NSString *RBNormalizeForMatch(NSString *value) {
  NSString *s = RBMessageDeleteSafeStr(value);
  if (!s.length) return @"";
  NSArray<NSString *> *parts = [s componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  NSMutableArray<NSString *> *nonEmpty = [NSMutableArray arrayWithCapacity:parts.count];
  for (NSString *p in parts) {
    if (p.length) [nonEmpty addObject:p];
  }
  return [[nonEmpty componentsJoinedByString:@" "] lowercaseString];
}

NSArray<NSDictionary *> *RBMessageDeleteParseList(id response) {
  id rawList = nil;
  if ([response isKindOfClass:NSArray.class]) {
    rawList = response;
  } else if ([response isKindOfClass:NSDictionary.class]) {
    rawList = ((NSDictionary *)response)[@"messages"];
  }
  if (![rawList isKindOfClass:NSArray.class]) return @[];

  NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
  for (id item in (NSArray *)rawList) {
    if (![item isKindOfClass:NSDictionary.class]) continue;
    NSDictionary *dict = (NSDictionary *)item;
    NSString *entryId = RBMessageDeleteSafeStr(dict[@"id"]);
    if (!entryId.length) continue;
    NSString *kind = RBMessageDeleteSafeStr(dict[@"kind"]);
    NSString *role = RBMessageDeleteSafeStr(dict[@"role"]);
    if (!role.length) {
      role = ([kind isEqualToString:@"message"] || [kind isEqualToString:@"user-attachment"]) ? @"user" : @"assistant";
    }
    NSString *text = RBMessageDeleteSafeStr(dict[@"text"]);
    if (!text.length) text = RBMessageDeleteSafeStr(dict[@"summary"]);
    NSString *senderName = RBMessageDeleteSafeStr(dict[@"senderName"]);
    double ts = [dict[@"timestampMs"] respondsToSelector:@selector(doubleValue)] ? [dict[@"timestampMs"] doubleValue] : 0.0;
    [out addObject:@{
      @"id": entryId,
      @"kind": kind,
      @"role": role,
      @"text": text,
      @"senderName": senderName,
      @"timestampMs": @(ts),
    }];
  }
  return out;
}

NSDictionary *RBMessageDeleteMatchEntry(NSArray<NSDictionary *> *messages,
                                        NSString *touchedText,
                                        NSString *roleHint) {
  if (!messages.count) return nil;
  NSString *needle = RBNormalizeForMatch(touchedText);
  if (!needle.length) return nil;
  NSString *role = RBMessageDeleteSafeStr(roleHint);

  NSDictionary *best = nil;
  NSInteger bestScore = 0;
  for (NSDictionary *entry in messages) {
    NSString *hay = RBNormalizeForMatch(entry[@"text"]);
    if (!hay.length) continue;
    NSInteger score = 0;
    if ([hay isEqualToString:needle]) {
      score = 1000;
    } else if ([hay containsString:needle]) {
      NSInteger diff = (NSInteger)labs((long)hay.length - (long)needle.length);
      score = 700 - MIN(200, diff);
    } else if ([needle containsString:hay] && hay.length >= 6) {
      score = 500 + (NSInteger)MIN((NSUInteger)200, hay.length);
    } else if (needle.length >= 6) {
      NSString *prefix = [needle substringToIndex:MIN((NSUInteger)24, needle.length)];
      if ([hay containsString:prefix]) score = 300;
    }
    if (score > 0 && role.length && [role isEqualToString:entry[@"role"]]) {
      score += 40;
    }
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }
  return best;
}

NSDictionary *RBMessageDeleteRequestBody(NSString *agentId, NSArray<NSString *> *ids) {
  NSString *aid = RBMessageDeleteSafeStr(agentId);
  if (!aid.length || aid.length > 128 || ![ids isKindOfClass:NSArray.class]) return nil;
  NSMutableOrderedSet<NSString *> *cleanIds = [NSMutableOrderedSet orderedSet];
  for (id raw in ids) {
    NSString *item = RBMessageDeleteSafeStr(raw);
    if (!item.length || item.length > 256) continue;
    [cleanIds addObject:item];
    if (cleanIds.count >= 200) break;
  }
  if (!cleanIds.count) return nil;
  return @{
    @"agentId": aid,
    @"ids": cleanIds.array,
  };
}

#if TARGET_OS_IPHONE

#import <QuartzCore/QuartzCore.h>
#import <UIKit/UIKit.h>
#import "RBHostAPI.h"
#import "RBLibrary.h"
#import "RBLocalize.h"
#import "RBTheme.h"

static NSString *RBLastTouchedText = @"";
static NSTimeInterval RBLastTouchTimestamp = 0.0;
static NSTimer *RBSheetPollTimer = nil;
static NSTimeInterval RBSuppressAttachUntil = 0.0;

@class RBInlineMultiSelectManager;
@class RBSheetAttachment;
static RBSheetAttachment *RBActiveSheetAttachment = nil;
static RBInlineMultiSelectManager *RBActiveInlineManager = nil;

static NSString *RBExtractLabelOrText(UIView *v) {
  if (!v) return @"";
  if ([v isKindOfClass:UILabel.class]) {
    return RBMessageDeleteSafeStr(((UILabel *)v).text);
  }
  if ([v isKindOfClass:UITextView.class]) {
    return RBMessageDeleteSafeStr(((UITextView *)v).text);
  }
  NSString *lbl = RBMessageDeleteSafeStr(v.accessibilityLabel);
  if (lbl.length) return lbl;
  if ([v respondsToSelector:@selector(attributedText)]) {
    id attr = [v valueForKey:@"attributedText"];
    if ([attr isKindOfClass:NSAttributedString.class]) {
      return RBMessageDeleteSafeStr(((NSAttributedString *)attr).string);
    }
  }
  return @"";
}

static BOOL RBLooksLikeTimestampOrIcon(NSString *s) {
  if (!s.length || s.length <= 1) return YES;
  NSString *low = [s lowercaseString];
  if ([low hasPrefix:@"today "] || [low hasPrefix:@"yesterday "] ||
      [s hasPrefix:@"今天"] || [s hasPrefix:@"昨天"]) {
    return YES;
  }
  NSRegularExpression *timeRe = [NSRegularExpression regularExpressionWithPattern:@"^\\d{1,2}:\\d{2}(\\s?[APap][Mm])?$"
                                                                          options:0
                                                                            error:nil];
  if ([timeRe numberOfMatchesInString:s options:0 range:NSMakeRange(0, s.length)] > 0) return YES;
  return NO;
}

static void RBCollectVisibleStrings(UIView *v, NSMutableArray<NSString *> *out, int depth, int *visited) {
  if (!v || depth > 10 || *visited >= 64 || v.hidden || v.alpha <= 0.05) return;
  (*visited)++;
  NSString *s = RBExtractLabelOrText(v);
  if (s.length && !RBLooksLikeTimestampOrIcon(s) && ![out containsObject:s]) {
    [out addObject:s];
  }
  for (UIView *sub in v.subviews) {
    RBCollectVisibleStrings(sub, out, depth + 1, visited);
  }
}

static BOOL RBViewIsOurOverlay(UIView *v) {
  UIView *cur = v;
  while (cur) {
    NSString *aid = cur.accessibilityIdentifier;
    if ([aid isEqualToString:@"rb_msg_delete_sheet_card"] ||
        [aid isEqualToString:@"rb_msg_inline_root"] ||
        [aid isEqualToString:@"rb_msg_confirm_sheet"]) {
      return YES;
    }
    cur = cur.superview;
  }
  return NO;
}

void RBMessageDeleteNoteTouch(id touchesObj, __unused id eventObj) {
  if (![touchesObj isKindOfClass:NSSet.class]) return;
  UITouch *touch = [((NSSet *)touchesObj) anyObject];
  if (![touch isKindOfClass:UITouch.class] || touch.phase != UITouchPhaseBegan) return;
  UIView *hit = touch.view;
  if (!hit || !hit.window) return;
  if (RBViewIsOurOverlay(hit)) return;

  UIView *cursor = hit;
  NSMutableArray<NSString *> *found = [NSMutableArray array];
  for (int up = 0; up < 5 && cursor; up++) {
    int visited = 0;
    RBCollectVisibleStrings(cursor, found, 0, &visited);
    if (found.count > 0 && cursor.bounds.size.height < 420) {
      break;
    }
    cursor = cursor.superview;
  }
  NSString *best = @"";
  for (NSString *cand in found) {
    if (cand.length > best.length) best = cand;
  }
  if (best.length) {
    RBLastTouchedText = best;
    RBLastTouchTimestamp = NSDate.date.timeIntervalSince1970;
  }
}

#pragma mark - Custom Sand Confirmation Sheet

@interface RBMessageConfirmSheet : UIViewController
@property(nonatomic, copy) NSString *confirmTitle;
@property(nonatomic, copy) NSString *confirmBody;
@property(nonatomic, copy) NSString *confirmLabel;
@property(nonatomic, assign) BOOL danger;
@property(nonatomic, assign) BOOL singleButton;
@property(nonatomic, copy) void (^onConfirm)(void);
@property(nonatomic, strong) UIView *scrim;
@property(nonatomic, strong) UIView *panel;
@property(nonatomic, strong) NSLayoutConstraint *panelBottom;
@end

@implementation RBMessageConfirmSheet

+ (void)presentFrom:(UIViewController *)presenter
              title:(NSString *)title
               body:(NSString *)body
       confirmLabel:(NSString *)confirmLabel
             danger:(BOOL)danger
       singleButton:(BOOL)singleButton
          onConfirm:(void (^)(void))onConfirm {
  if (!presenter) return;
  UIViewController *top = presenter;
  while (top.presentedViewController && !top.presentedViewController.isBeingDismissed) {
    top = top.presentedViewController;
  }
  RBMessageConfirmSheet *vc = [RBMessageConfirmSheet new];
  vc.modalPresentationStyle = UIModalPresentationOverFullScreen;
  vc.modalTransitionStyle = UIModalTransitionStyleCrossDissolve;
  vc.confirmTitle = title ?: @"";
  vc.confirmBody = body ?: @"";
  vc.confirmLabel = confirmLabel ?: @"";
  vc.danger = danger;
  vc.singleButton = singleButton;
  vc.onConfirm = onConfirm;
  [top presentViewController:vc animated:NO completion:nil];
}

- (void)viewDidLoad {
  [super viewDidLoad];
  self.view.backgroundColor = UIColor.clearColor;
  self.view.accessibilityViewIsModal = YES;

  self.scrim = [UIView new];
  self.scrim.translatesAutoresizingMaskIntoConstraints = NO;
  self.scrim.backgroundColor = RBThemeScrim();
  self.scrim.alpha = 0;
  [self.scrim addGestureRecognizer:[[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(cancelTapped)]];
  [self.view addSubview:self.scrim];

  self.panel = [UIView new];
  self.panel.translatesAutoresizingMaskIntoConstraints = NO;
  self.panel.backgroundColor = RBThemeElevated();
  self.panel.layer.cornerRadius = 24;
  if (@available(iOS 13.0, *)) {
    self.panel.layer.cornerCurve = kCACornerCurveContinuous;
  }
  self.panel.layer.maskedCorners = kCALayerMinXMinYCorner | kCALayerMaxXMinYCorner;
  self.panel.layer.borderWidth = 1.0 / UIScreen.mainScreen.scale;
  self.panel.layer.borderColor = RBThemeBorder().CGColor;
  self.panel.accessibilityIdentifier = @"rb_msg_confirm_sheet";
  [self.view addSubview:self.panel];

  UIView *grabber = [UIView new];
  grabber.translatesAutoresizingMaskIntoConstraints = NO;
  grabber.backgroundColor = RBThemeBorder();
  grabber.layer.cornerRadius = 2.5;
  [self.panel addSubview:grabber];

  UILabel *titleLbl = [UILabel new];
  titleLbl.translatesAutoresizingMaskIntoConstraints = NO;
  titleLbl.font = RBThemeFont(18, UIFontWeightSemibold);
  titleLbl.textColor = RBThemeTextPrimary();
  titleLbl.numberOfLines = 0;
  titleLbl.text = self.confirmTitle;
  [self.panel addSubview:titleLbl];

  UILabel *bodyLbl = [UILabel new];
  bodyLbl.translatesAutoresizingMaskIntoConstraints = NO;
  bodyLbl.font = RBThemeFont(14, UIFontWeightRegular);
  bodyLbl.textColor = RBThemeTextSecondary();
  bodyLbl.numberOfLines = 0;
  bodyLbl.text = self.confirmBody;
  [self.panel addSubview:bodyLbl];

  UIStackView *buttons = [UIStackView new];
  buttons.translatesAutoresizingMaskIntoConstraints = NO;
  buttons.axis = UILayoutConstraintAxisHorizontal;
  buttons.spacing = 10;
  buttons.distribution = UIStackViewDistributionFillEqually;
  [self.panel addSubview:buttons];

  if (!self.singleButton) {
    UIButton *cancelBtn = [UIButton buttonWithType:UIButtonTypeSystem];
    RBThemeStyleButton(cancelBtn, RBL(@"取消", @"Cancel"), NO);
    cancelBtn.layer.cornerRadius = 23;
    cancelBtn.accessibilityIdentifier = @"rb_msg_confirm_cancel";
    [cancelBtn addTarget:self action:@selector(cancelTapped) forControlEvents:UIControlEventTouchUpInside];
    [cancelBtn.heightAnchor constraintEqualToConstant:46].active = YES;
    [buttons addArrangedSubview:cancelBtn];
  }

  UIButton *okBtn = [UIButton buttonWithType:UIButtonTypeSystem];
  RBThemeStyleButton(okBtn, self.confirmLabel, YES);
  if (self.danger) {
    okBtn.backgroundColor = RBThemeDanger();
    [okBtn setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
  }
  okBtn.layer.cornerRadius = 23;
  okBtn.accessibilityIdentifier = @"rb_msg_confirm_action";
  [okBtn addTarget:self action:@selector(confirmTapped) forControlEvents:UIControlEventTouchUpInside];
  [okBtn.heightAnchor constraintEqualToConstant:46].active = YES;
  [buttons addArrangedSubview:okBtn];

  self.panelBottom = [self.panel.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor constant:360];
  [NSLayoutConstraint activateConstraints:@[
    [self.scrim.topAnchor constraintEqualToAnchor:self.view.topAnchor],
    [self.scrim.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
    [self.scrim.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
    [self.scrim.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],

    [self.panel.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
    [self.panel.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
    self.panelBottom,

    [grabber.topAnchor constraintEqualToAnchor:self.panel.topAnchor constant:10],
    [grabber.centerXAnchor constraintEqualToAnchor:self.panel.centerXAnchor],
    [grabber.widthAnchor constraintEqualToConstant:36],
    [grabber.heightAnchor constraintEqualToConstant:5],

    [titleLbl.topAnchor constraintEqualToAnchor:grabber.bottomAnchor constant:16],
    [titleLbl.leadingAnchor constraintEqualToAnchor:self.panel.leadingAnchor constant:20],
    [titleLbl.trailingAnchor constraintEqualToAnchor:self.panel.trailingAnchor constant:-20],

    [bodyLbl.topAnchor constraintEqualToAnchor:titleLbl.bottomAnchor constant:8],
    [bodyLbl.leadingAnchor constraintEqualToAnchor:self.panel.leadingAnchor constant:20],
    [bodyLbl.trailingAnchor constraintEqualToAnchor:self.panel.trailingAnchor constant:-20],

    [buttons.topAnchor constraintEqualToAnchor:bodyLbl.bottomAnchor constant:20],
    [buttons.leadingAnchor constraintEqualToAnchor:self.panel.leadingAnchor constant:20],
    [buttons.trailingAnchor constraintEqualToAnchor:self.panel.trailingAnchor constant:-20],
    [buttons.bottomAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.bottomAnchor constant:-16],
  ]];
}

- (void)viewDidAppear:(BOOL)animated {
  [super viewDidAppear:animated];
  [self.view layoutIfNeeded];
  self.panelBottom.constant = 0;
  [UIView animateWithDuration:0.24
                        delay:0
       usingSpringWithDamping:0.92
        initialSpringVelocity:0.4
                      options:UIViewAnimationOptionCurveEaseOut
                   animations:^{
    self.scrim.alpha = 1.0;
    [self.view layoutIfNeeded];
  } completion:nil];
}

- (void)dismissSheetWithCompletion:(void (^)(void))done {
  self.panelBottom.constant = self.panel.bounds.size.height + 40;
  [UIView animateWithDuration:0.18 animations:^{
    self.scrim.alpha = 0;
    [self.view layoutIfNeeded];
  } completion:^(__unused BOOL finished) {
    [self dismissViewControllerAnimated:NO completion:done];
  }];
}

- (void)cancelTapped {
  [self dismissSheetWithCompletion:nil];
}

- (void)confirmTapped {
  void (^cb)(void) = self.onConfirm;
  [self dismissSheetWithCompletion:^{
    if (cb) cb();
  }];
}

@end

static void RBShowMessageErrorSheet(NSString *title, NSString *message) {
  [RBMessageConfirmSheet presentFrom:RBTopController()
                               title:title
                                body:message
                        confirmLabel:RBL(@"好", @"OK")
                              danger:NO
                        singleButton:YES
                           onConfirm:nil];
}

#pragma mark - In-Place Conversation List Inline Multi-Select

@interface RBInlineMultiSelectManager : NSObject <UIGestureRecognizerDelegate>
@property(nonatomic, copy) NSString *agentId;
@property(nonatomic, copy) NSArray<NSDictionary *> *messages;
@property(nonatomic, strong) NSMutableSet<NSString *> *selectedIds;
@property(nonatomic, weak) UIWindow *hostWindow;
@property(nonatomic, weak) UIScrollView *chatScrollView;
@property(nonatomic, strong) UIView *inlineRoot;
@property(nonatomic, strong) UIView *checkboxLayer;
@property(nonatomic, strong) UIView *bottomBar;
@property(nonatomic, strong) UILabel *countLabel;
@property(nonatomic, strong) UIButton *selectAllButton;
@property(nonatomic, strong) UIButton *deleteButton;
@property(nonatomic, strong) UITapGestureRecognizer *rowTapRecognizer;
@property(nonatomic, strong) CADisplayLink *displayLink;
@property(nonatomic, strong) NSMapTable<UIView *, NSNumber *> *shiftedRows;
@property(nonatomic, strong) NSMutableArray<UIView *> *rowViews;
@property(nonatomic, strong) NSMutableArray<NSString *> *rowEntryIds;
@property(nonatomic, strong) NSMutableArray<UIImageView *> *checkboxPool;
@property(nonatomic, assign) BOOL deleting;
- (BOOL)enter;
- (void)exit;
@end

static void RBCollectScrollViewsInView(UIView *v, NSMutableArray<UIScrollView *> *out, int depth) {
  if (!v || depth > 24 || v.hidden || v.alpha <= 0.05) return;
  if (RBViewIsOurOverlay(v)) return;
  if ([v isKindOfClass:UIScrollView.class]) {
    [out addObject:(UIScrollView *)v];
  }
  for (UIView *sub in v.subviews) {
    RBCollectScrollViewsInView(sub, out, depth + 1);
  }
}

static UIScrollView *RBFindChatScrollViewInWindow(UIWindow *win) {
  if (!win) return nil;
  NSMutableArray<UIScrollView *> *candidates = [NSMutableArray array];
  RBCollectScrollViewsInView(win, candidates, 0);

  UIScrollView *best = nil;
  CGFloat bestArea = 0;
  for (UIScrollView *sv in candidates) {
    CGRect r = [sv convertRect:sv.bounds toView:win];
    if (r.size.height < win.bounds.size.height * 0.25 || r.size.width < win.bounds.size.width * 0.7) continue;
    CGFloat area = r.size.width * r.size.height;
    if (area > bestArea) {
      bestArea = area;
      best = sv;
    }
  }
  return best;
}

@implementation RBInlineMultiSelectManager

- (instancetype)initWithAgentId:(NSString *)agentId
                       messages:(NSArray<NSDictionary *> *)messages
                    preselectId:(NSString *)preselectId {
  self = [super init];
  if (self) {
    _agentId = [agentId copy];
    _messages = [messages copy];
    _selectedIds = [NSMutableSet set];
    if (preselectId.length) [_selectedIds addObject:preselectId];
    _shiftedRows = [NSMapTable weakToStrongObjectsMapTable];
    _rowViews = [NSMutableArray array];
    _rowEntryIds = [NSMutableArray array];
    _checkboxPool = [NSMutableArray array];
  }
  return self;
}

- (BOOL)enter {
  UIViewController *top = RBTopController();
  UIWindow *win = top.view.window;
  if (!win) return NO;
  UIScrollView *scroll = RBFindChatScrollViewInWindow(win);
  if (!scroll) return NO;

  self.hostWindow = win;
  self.chatScrollView = scroll;

  UIView *root = [[UIView alloc] initWithFrame:win.bounds];
  root.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
  root.accessibilityIdentifier = @"rb_msg_inline_root";
  root.backgroundColor = UIColor.clearColor;
  self.inlineRoot = root;

  // Transparent passthrough layer holding visual checkbox circles in the left gutter
  UIView *cbLayer = [[UIView alloc] initWithFrame:win.bounds];
  cbLayer.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
  cbLayer.userInteractionEnabled = NO;
  self.checkboxLayer = cbLayer;
  [root addSubview:cbLayer];

  [self buildBottomBarInRoot:root];
  [win addSubview:root];

  UITapGestureRecognizer *tap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(handleChatTap:)];
  tap.cancelsTouchesInView = YES;
  tap.delegate = self;
  [scroll addGestureRecognizer:tap];
  self.rowTapRecognizer = tap;

  self.displayLink = [CADisplayLink displayLinkWithTarget:self selector:@selector(syncFrame)];
  [self.displayLink addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];

  [self updateBottomBar];
  [self syncFrame];
  return YES;
}

- (void)exit {
  [self.displayLink invalidate];
  self.displayLink = nil;
  if (self.rowTapRecognizer && self.chatScrollView) {
    [self.chatScrollView removeGestureRecognizer:self.rowTapRecognizer];
  }
  self.rowTapRecognizer = nil;
  for (UIView *v in self.shiftedRows) {
    v.transform = CGAffineTransformIdentity;
  }
  [self.shiftedRows removeAllObjects];
  [self.inlineRoot removeFromSuperview];
  self.inlineRoot = nil;
  self.checkboxLayer = nil;
  self.bottomBar = nil;
  [self.rowViews removeAllObjects];
  [self.rowEntryIds removeAllObjects];
  [self.checkboxPool removeAllObjects];
}

- (void)buildBottomBarInRoot:(UIView *)root {
  UIView *bar = [UIView new];
  bar.translatesAutoresizingMaskIntoConstraints = NO;
  bar.backgroundColor = RBThemeElevated();
  bar.accessibilityIdentifier = @"rb_msg_inline_bar";
  self.bottomBar = bar;
  [root addSubview:bar];

  UIView *topLine = [UIView new];
  topLine.translatesAutoresizingMaskIntoConstraints = NO;
  topLine.backgroundColor = RBThemeBorder();
  [bar addSubview:topLine];

  UIButton *cancelBtn = [UIButton buttonWithType:UIButtonTypeSystem];
  cancelBtn.translatesAutoresizingMaskIntoConstraints = NO;
  RBThemeStyleButton(cancelBtn, RBL(@"取消", @"Cancel"), NO);
  cancelBtn.contentEdgeInsets = UIEdgeInsetsMake(7, 14, 7, 14);
  cancelBtn.layer.cornerRadius = 17;
  cancelBtn.accessibilityIdentifier = @"rb_msg_cancel_multi";
  [cancelBtn addTarget:self action:@selector(cancelTapped) forControlEvents:UIControlEventTouchUpInside];
  [bar addSubview:cancelBtn];

  UIButton *selAll = [UIButton buttonWithType:UIButtonTypeSystem];
  selAll.translatesAutoresizingMaskIntoConstraints = NO;
  selAll.titleLabel.font = RBThemeFont(14, UIFontWeightSemibold);
  [selAll setTitleColor:RBThemeAccent() forState:UIControlStateNormal];
  selAll.accessibilityIdentifier = @"rb_msg_select_all";
  [selAll addTarget:self action:@selector(toggleSelectAll) forControlEvents:UIControlEventTouchUpInside];
  self.selectAllButton = selAll;
  [bar addSubview:selAll];

  UILabel *cnt = [UILabel new];
  cnt.translatesAutoresizingMaskIntoConstraints = NO;
  cnt.font = RBThemeFont(13.5, UIFontWeightMedium);
  cnt.textColor = RBThemeTextSecondary();
  cnt.textAlignment = NSTextAlignmentCenter;
  self.countLabel = cnt;
  [bar addSubview:cnt];

  UIButton *del = [UIButton buttonWithType:UIButtonTypeSystem];
  del.translatesAutoresizingMaskIntoConstraints = NO;
  del.titleLabel.font = RBThemeFont(14, UIFontWeightSemibold);
  del.layer.cornerRadius = 18;
  del.contentEdgeInsets = UIEdgeInsetsMake(8, 16, 8, 16);
  del.accessibilityIdentifier = @"rb_msg_delete_confirm_multi";
  [del setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
  [del addTarget:self action:@selector(deleteTapped) forControlEvents:UIControlEventTouchUpInside];
  self.deleteButton = del;
  [bar addSubview:del];

  [NSLayoutConstraint activateConstraints:@[
    [bar.leadingAnchor constraintEqualToAnchor:root.leadingAnchor],
    [bar.trailingAnchor constraintEqualToAnchor:root.trailingAnchor],
    [bar.bottomAnchor constraintEqualToAnchor:root.bottomAnchor],

    [topLine.topAnchor constraintEqualToAnchor:bar.topAnchor],
    [topLine.leadingAnchor constraintEqualToAnchor:bar.leadingAnchor],
    [topLine.trailingAnchor constraintEqualToAnchor:bar.trailingAnchor],
    [topLine.heightAnchor constraintEqualToConstant:1.0 / UIScreen.mainScreen.scale],

    [cancelBtn.leadingAnchor constraintEqualToAnchor:bar.leadingAnchor constant:14],
    [cancelBtn.centerYAnchor constraintEqualToAnchor:del.centerYAnchor],

    [selAll.leadingAnchor constraintEqualToAnchor:cancelBtn.trailingAnchor constant:10],
    [selAll.centerYAnchor constraintEqualToAnchor:del.centerYAnchor],

    [cnt.leadingAnchor constraintGreaterThanOrEqualToAnchor:selAll.trailingAnchor constant:6],
    [cnt.trailingAnchor constraintLessThanOrEqualToAnchor:del.leadingAnchor constant:-6],
    [cnt.centerYAnchor constraintEqualToAnchor:del.centerYAnchor],

    [del.topAnchor constraintEqualToAnchor:bar.topAnchor constant:12],
    [del.trailingAnchor constraintEqualToAnchor:bar.trailingAnchor constant:-14],
    [del.bottomAnchor constraintEqualToAnchor:root.safeAreaLayoutGuide.bottomAnchor constant:-12],
  ]];
}

- (void)syncFrame {
  UIWindow *win = self.hostWindow;
  UIScrollView *sv = self.chatScrollView;
  if (!win || !sv || !sv.window || !self.inlineRoot.superview) {
    [self exit];
    if (RBActiveInlineManager == self) RBActiveInlineManager = nil;
    return;
  }

  UIView *host = sv.subviews.firstObject;
  for (int peel = 0; peel < 4 && host && host.subviews.count == 1; peel++) {
    UIView *only = host.subviews.firstObject;
    if (only.subviews.count >= 2 && only.bounds.size.width >= sv.bounds.size.width * 0.85) {
      host = only;
    } else {
      break;
    }
  }
  if (!host) return;

  CGFloat barTopY = self.bottomBar.frame.origin.y > 100
      ? self.bottomBar.frame.origin.y
      : (win.bounds.size.height - 96);
  CGFloat minTopY = MAX(64.0, [sv convertRect:sv.bounds toView:win].origin.y);

  NSMutableArray<UIView *> *nextViews = [NSMutableArray array];
  NSMutableArray<NSString *> *nextIds = [NSMutableArray array];
  NSMutableSet<NSString *> *usedIds = [NSMutableSet set];

  NSMutableArray<NSDictionary *> *rawRows = [NSMutableArray array];
  for (UIView *row in host.subviews) {
    if (row.hidden || row.alpha <= 0.05) continue;
    CGRect r = [row convertRect:row.bounds toView:win];
    if (r.size.height < 22 || CGRectGetMaxY(r) <= minTopY || r.origin.y >= barTopY) continue;
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    int visited = 0;
    RBCollectVisibleStrings(row, parts, 0, &visited);
    NSString *joined = [parts componentsJoinedByString:@" "];
    if (!joined.length) continue;

    BOOL isLeft = NO;
    BOOL wasShifted = [[self.shiftedRows objectForKey:row] boolValue];
    CGFloat unshiftedX = r.origin.x - (wasShifted ? 36.0 : 0.0);
    if (unshiftedX < 52.0) isLeft = YES;

    if (isLeft) {
      if (!wasShifted) {
        row.transform = CGAffineTransformMakeTranslation(36.0, 0);
        [self.shiftedRows setObject:@YES forKey:row];
      }
    } else if (wasShifted) {
      row.transform = CGAffineTransformIdentity;
      [self.shiftedRows setObject:@NO forKey:row];
    }

    CGRect visR = [row convertRect:row.bounds toView:win];
    NSDictionary *matched = RBMessageDeleteMatchEntry(self.messages, joined, nil);
    if (matched && ![usedIds containsObject:matched[@"id"]]) {
      [usedIds addObject:matched[@"id"]];
    } else {
      matched = nil;
    }
    [rawRows addObject:@{
      @"view": row,
      @"rect": [NSValue valueWithCGRect:visR],
      @"text": joined,
      @"match": matched ?: NSNull.null,
    }];
  }

  [rawRows sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
    CGFloat ya = [a[@"rect"] CGRectValue].origin.y;
    CGFloat yb = [b[@"rect"] CGRectValue].origin.y;
    if (ya < yb) return NSOrderedAscending;
    if (ya > yb) return NSOrderedDescending;
    return NSOrderedSame;
  }];

  // Disambiguate duplicate rows bottom-up
  for (NSInteger i = (NSInteger)rawRows.count - 1; i >= 0; i--) {
    NSDictionary *item = rawRows[(NSUInteger)i];
    if (item[@"match"] != NSNull.null) continue;
    NSString *norm = RBNormalizeForMatch(item[@"text"]);
    for (NSInteger j = (NSInteger)self.messages.count - 1; j >= 0; j--) {
      NSDictionary *cand = self.messages[(NSUInteger)j];
      NSString *cid = RBMessageDeleteSafeStr(cand[@"id"]);
      if (!cid.length || [usedIds containsObject:cid]) continue;
      NSString *cn = RBNormalizeForMatch(cand[@"text"]);
      if (cn.length && ([cn isEqualToString:norm] || [norm containsString:cn] || [cn containsString:norm])) {
        [usedIds addObject:cid];
        NSMutableDictionary *mut = [item mutableCopy];
        mut[@"match"] = cand;
        rawRows[(NSUInteger)i] = mut;
        break;
      }
    }
  }

  NSUInteger cbIdx = 0;
  for (NSDictionary *item in rawRows) {
    id m = item[@"match"];
    if (m == NSNull.null) continue;
    NSString *mid = RBMessageDeleteSafeStr(m[@"id"]);
    if (!mid.length) continue;
    CGRect r = [item[@"rect"] CGRectValue];
    CGFloat cy = r.size.height <= 64.0 ? CGRectGetMidY(r) : MIN(CGRectGetMaxY(r) - 18.0, r.origin.y + 24.0);
    if (cy <= minTopY + 8 || cy >= barTopY - 10) continue;

    [nextViews addObject:item[@"view"]];
    [nextIds addObject:mid];

    UIImageView *cb = nil;
    if (cbIdx < self.checkboxPool.count) {
      cb = self.checkboxPool[cbIdx];
    } else {
      cb = [[UIImageView alloc] initWithFrame:CGRectMake(0, 0, 22, 22)];
      cb.contentMode = UIViewContentModeCenter;
      cb.layer.cornerRadius = 11.0;
      [self.checkboxPool addObject:cb];
      [self.checkboxLayer addSubview:cb];
    }
    cb.hidden = NO;
    cb.frame = CGRectMake(12.0, cy - 11.0, 22.0, 22.0);
    BOOL checked = [self.selectedIds containsObject:mid];
    if (checked) {
      cb.backgroundColor = RBThemeDanger();
      cb.layer.borderWidth = 0;
      cb.image = [RBGlyphImage(RBGlyphCheck, 13, 2.4) imageWithRenderingMode:UIImageRenderingModeAlwaysTemplate];
      cb.tintColor = UIColor.whiteColor;
    } else {
      cb.backgroundColor = RBThemeElevated();
      cb.layer.borderWidth = 1.5;
      cb.layer.borderColor = RBThemeTextMuted().CGColor;
      cb.image = nil;
    }
    cb.accessibilityIdentifier = [NSString stringWithFormat:@"rb_msg_cb_%@", mid];
    cbIdx++;
  }
  while (cbIdx < self.checkboxPool.count) {
    self.checkboxPool[cbIdx].hidden = YES;
    cbIdx++;
  }

  [self.rowViews setArray:nextViews];
  [self.rowEntryIds setArray:nextIds];
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer shouldReceiveTouch:(UITouch *)touch {
  CGPoint pt = [touch locationInView:self.inlineRoot];
  if (pt.y >= self.bottomBar.frame.origin.y) return NO;
  return YES;
}

- (void)handleChatTap:(UITapGestureRecognizer *)tap {
  if (self.deleting || tap.state != UIGestureRecognizerStateEnded) return;
  CGPoint winPt = [tap locationInView:self.hostWindow];
  if (winPt.y >= self.bottomBar.frame.origin.y) return;

  for (NSUInteger i = 0; i < self.rowViews.count && i < self.rowEntryIds.count; i++) {
    UIView *rv = self.rowViews[i];
    CGRect r = [rv convertRect:rv.bounds toView:self.hostWindow];
    if (winPt.y >= r.origin.y - 4 && winPt.y <= CGRectGetMaxY(r) + 4) {
      NSString *mid = self.rowEntryIds[i];
      if ([self.selectedIds containsObject:mid]) [self.selectedIds removeObject:mid];
      else [self.selectedIds addObject:mid];
      [self updateBottomBar];
      [self syncFrame];
      return;
    }
  }
}

- (void)updateBottomBar {
  NSUInteger n = self.selectedIds.count;
  self.countLabel.text = [NSString stringWithFormat:RBL(@"已选 %lu 条", @"%lu selected"), (unsigned long)n];
  NSString *btnTitle = n > 0
      ? [NSString stringWithFormat:RBL(@"删除 (%lu)", @"Delete (%lu)"), (unsigned long)n]
      : RBL(@"删除", @"Delete");
  [self.deleteButton setTitle:btnTitle forState:UIControlStateNormal];
  BOOL canDelete = (n > 0 && !self.deleting);
  self.deleteButton.enabled = canDelete;
  self.deleteButton.backgroundColor = canDelete ? RBThemeDanger() : RBThemeSecondaryFill();
  [self.deleteButton setTitleColor:(canDelete ? UIColor.whiteColor : RBThemeTextMuted()) forState:UIControlStateNormal];

  BOOL allSelected = (self.messages.count > 0 && n == self.messages.count);
  [self.selectAllButton setTitle:(allSelected ? RBL(@"取消全选", @"Clear") : RBL(@"全选", @"Select all"))
                        forState:UIControlStateNormal];
}

- (void)cancelTapped {
  if (self.deleting) return;
  [self exit];
  if (RBActiveInlineManager == self) RBActiveInlineManager = nil;
}

- (void)toggleSelectAll {
  if (self.deleting) return;
  if (self.selectedIds.count == self.messages.count) {
    [self.selectedIds removeAllObjects];
  } else {
    for (NSDictionary *m in self.messages) {
      NSString *mid = RBMessageDeleteSafeStr(m[@"id"]);
      if (mid.length) [self.selectedIds addObject:mid];
    }
  }
  [self updateBottomBar];
  [self syncFrame];
}

- (void)deleteTapped {
  if (self.deleting || !self.selectedIds.count) return;
  NSUInteger count = self.selectedIds.count;
  NSString *title = count == 1
      ? RBL(@"删除选中消息？", @"Delete selected message?")
      : [NSString stringWithFormat:RBL(@"删除选中的 %lu 条消息？", @"Delete %lu messages?"), (unsigned long)count];
  NSString *msg = RBL(@"所选消息将被永久删除，此操作无法撤销。",
                      @"Selected messages will be permanently deleted. This cannot be undone.");
  __weak typeof(self) weakSelf = self;
  [RBMessageConfirmSheet presentFrom:RBTopController()
                               title:title
                                body:msg
                        confirmLabel:RBL(@"删除", @"Delete")
                              danger:YES
                        singleButton:NO
                           onConfirm:^{
    [weakSelf executeDelete];
  }];
}

- (void)executeDelete {
  NSDictionary *body = RBMessageDeleteRequestBody(self.agentId, self.selectedIds.allObjects);
  if (!body) return;
  self.deleting = YES;
  [self updateBottomBar];
  __weak typeof(self) weakSelf = self;
  RBHostRequest(@"POST", @"/local/messages/delete", body, 30.0, ^(NSInteger status, id json, NSError *error) {
    __strong typeof(weakSelf) strongSelf = weakSelf;
    if (!strongSelf) return;
    if (error || status < 200 || status >= 300) {
      strongSelf.deleting = NO;
      [strongSelf updateBottomBar];
      RBShowMessageErrorSheet(RBL(@"删除失败", @"Delete failed"), RBHostErrorMessage(json, error, status));
      return;
    }
    [strongSelf exit];
    if (RBActiveInlineManager == strongSelf) RBActiveInlineManager = nil;
  });
}

@end

#pragma mark - Native Sheet Card Injection

@interface RBSheetAttachment : NSObject
@property(nonatomic, weak) UIWindow *sheetWindow;
@property(nonatomic, weak) UIScrollView *scrollView;
@property(nonatomic, weak) UIView *actionsCard;
@property(nonatomic, weak) UIView *reportCard;
@property(nonatomic, strong) UIView *injectedCard;
@property(nonatomic, copy) NSString *agentId;
@property(nonatomic, copy) NSString *touchedText;
@property(nonatomic, assign) UIEdgeInsets origContentInset;
@property(nonatomic, assign) CGFloat cardHeight;
@property(nonatomic, strong) CADisplayLink *displayLink;
- (void)detach;
@end

static void RBScanSheetTree(UIView *v, NSMutableDictionary *state, int depth, int *visited) {
  if (!v || depth > 18 || *visited >= 260 || v.hidden || v.alpha <= 0.01) return;
  if ([v.accessibilityIdentifier isEqualToString:@"rb_msg_delete_sheet_card"] ||
      [v.accessibilityIdentifier isEqualToString:@"rb_msg_inline_root"] ||
      [v.accessibilityIdentifier isEqualToString:@"rb_msg_confirm_sheet"]) {
    state[@"isOurs"] = @YES;
    return;
  }
  (*visited)++;
  if ([v isKindOfClass:UIScrollView.class] && !state[@"scrollView"]) {
    state[@"scrollView"] = v;
  }
  NSString *s = RBExtractLabelOrText(v);
  if (s.length) {
    NSString *low = [s lowercaseString];
    if ([low isEqualToString:@"reply"] || [s isEqualToString:@"回复"] || [s isEqualToString:@"回覆"]) {
      state[@"hasReply"] = @YES;
    } else if ([low isEqualToString:@"copy"] || [s isEqualToString:@"复制"] || [s isEqualToString:@"複製"]) {
      state[@"hasCopy"] = @YES;
      if (!state[@"copyView"]) state[@"copyView"] = v;
    } else if ([low isEqualToString:@"select text"] || [s isEqualToString:@"选择文本"] || [s isEqualToString:@"選擇文字"]) {
      state[@"hasSelectText"] = @YES;
      if (!state[@"copyView"]) state[@"copyView"] = v;
    } else if ([low isEqualToString:@"mark as unread"] || [low isEqualToString:@"mark unread"] ||
               [s isEqualToString:@"标为未读"] || [s isEqualToString:@"標為未讀"]) {
      state[@"hasMarkUnread"] = @YES;
    } else if ([low isEqualToString:@"report"] || [s isEqualToString:@"举报"] || [s isEqualToString:@"檢舉"]) {
      if (!state[@"reportView"]) state[@"reportView"] = v;
    }
  }
  for (UIView *sub in v.subviews) {
    RBScanSheetTree(sub, state, depth + 1, visited);
    if ([state[@"isOurs"] boolValue]) return;
  }
}

static UIView *RBDirectChildOfContentContaining(UIScrollView *scroll, UIView *descendant) {
  UIView *content = scroll.subviews.firstObject;
  if (!content || !descendant) return nil;
  UIView *cur = descendant;
  while (cur && cur.superview) {
    if (cur.superview == content) return cur;
    cur = cur.superview;
  }
  return nil;
}

static BOOL RBFindUpstreamSheet(UIWindow **outWindow,
                                UIScrollView **outScroll,
                                UIView **outCopyCard,
                                UIView **outReportCard) {
  for (UIScene *s in UIApplication.sharedApplication.connectedScenes) {
    if (![s isKindOfClass:UIWindowScene.class]) continue;
    NSArray<UIWindow *> *wins = ((UIWindowScene *)s).windows;
    for (NSInteger i = (NSInteger)wins.count - 1; i >= 0; i--) {
      UIWindow *w = wins[(NSUInteger)i];
      if (w.hidden || w.alpha <= 0.01) continue;
      NSMutableDictionary *state = [NSMutableDictionary dictionary];
      int visited = 0;
      RBScanSheetTree(w, state, 0, &visited);
      if ([state[@"isOurs"] boolValue]) continue;
      BOOL match = ([state[@"hasReply"] boolValue] && [state[@"hasCopy"] boolValue]) ||
                   ([state[@"hasCopy"] boolValue] && [state[@"hasSelectText"] boolValue]) ||
                   ([state[@"hasReply"] boolValue] && [state[@"hasMarkUnread"] boolValue]);
      if (match && state[@"scrollView"]) {
        UIScrollView *sv = state[@"scrollView"];
        if (outWindow) *outWindow = w;
        if (outScroll) *outScroll = sv;
        if (outCopyCard) *outCopyCard = RBDirectChildOfContentContaining(sv, state[@"copyView"]);
        if (outReportCard) *outReportCard = RBDirectChildOfContentContaining(sv, state[@"reportView"]);
        return YES;
      }
    }
  }
  return NO;
}

static void RBDismissUpstreamSheetThen(UIWindow *sheetWin, void (^afterDismiss)(void)) {
  if (sheetWin) {
    UIViewController *top = sheetWin.rootViewController;
    while (top.presentedViewController) top = top.presentedViewController;
    if (top && top != sheetWin.rootViewController) {
      [top dismissViewControllerAnimated:YES completion:afterDismiss];
      return;
    }
    [sheetWin endEditing:YES];
  }
  if (afterDismiss) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.18 * NSEC_PER_SEC)), dispatch_get_main_queue(), afterDismiss);
  }
}

static void RBStartSingleDelete(NSString *agentId, NSString *touchedText) {
  UIViewController *top = RBTopController();
  if (!top) return;
  RBHostRequest(@"POST", @"/local/messages/list", @{ @"agentId": agentId, @"limit": @200 }, 20.0, ^(NSInteger status, id json, NSError *error) {
    if (error || status < 200 || status >= 300) {
      RBShowMessageErrorSheet(RBL(@"加载失败", @"Failed to load messages"), RBHostErrorMessage(json, error, status));
      return;
    }
    NSArray<NSDictionary *> *msgs = RBMessageDeleteParseList(json);
    NSDictionary *matched = RBMessageDeleteMatchEntry(msgs, touchedText, nil);
    if (!matched) {
      if (RBActiveInlineManager) {
        [RBActiveInlineManager exit];
        RBActiveInlineManager = nil;
      }
      RBInlineMultiSelectManager *mgr = [[RBInlineMultiSelectManager alloc] initWithAgentId:agentId messages:msgs preselectId:nil];
      if ([mgr enter]) RBActiveInlineManager = mgr;
      return;
    }
    NSString *msgId = matched[@"id"];
    NSString *preview = RBMessageDeleteSafeStr(matched[@"text"]);
    NSString *clipped = preview.length > 72 ? [[preview substringToIndex:69] stringByAppendingString:@"..."] : preview;
    NSString *body = clipped.length
        ? [NSString stringWithFormat:RBL(@"“%@”将被永久删除，无法恢复。", @"\"%@\" will be permanently deleted."), clipped]
        : RBL(@"这条消息将被永久删除，无法恢复。", @"This message will be permanently deleted.");
    [RBMessageConfirmSheet presentFrom:RBTopController()
                                 title:RBL(@"删除这条消息？", @"Delete this message?")
                                  body:body
                          confirmLabel:RBL(@"删除", @"Delete")
                                danger:YES
                          singleButton:NO
                             onConfirm:^{
      NSDictionary *req = RBMessageDeleteRequestBody(agentId, @[msgId]);
      if (!req) return;
      RBHostRequest(@"POST", @"/local/messages/delete", req, 30.0, ^(NSInteger dStatus, id dJson, NSError *dErr) {
        if (dErr || dStatus < 200 || dStatus >= 300) {
          RBShowMessageErrorSheet(RBL(@"删除失败", @"Delete failed"), RBHostErrorMessage(dJson, dErr, dStatus));
        }
      });
    }];
  });
}

static void RBStartMultiSelect(NSString *agentId, NSString *touchedText) {
  UIViewController *top = RBTopController();
  if (!top) return;
  RBHostRequest(@"POST", @"/local/messages/list", @{ @"agentId": agentId, @"limit": @200 }, 20.0, ^(NSInteger status, id json, NSError *error) {
    if (error || status < 200 || status >= 300) {
      RBShowMessageErrorSheet(RBL(@"加载失败", @"Failed to load messages"), RBHostErrorMessage(json, error, status));
      return;
    }
    NSArray<NSDictionary *> *msgs = RBMessageDeleteParseList(json);
    NSDictionary *matched = RBMessageDeleteMatchEntry(msgs, touchedText, nil);
    if (RBActiveInlineManager) {
      [RBActiveInlineManager exit];
      RBActiveInlineManager = nil;
    }
    RBInlineMultiSelectManager *mgr = [[RBInlineMultiSelectManager alloc] initWithAgentId:agentId
                                                                                 messages:msgs
                                                                              preselectId:matched[@"id"]];
    if ([mgr enter]) RBActiveInlineManager = mgr;
  });
}

@implementation RBSheetAttachment

- (UIButton *)makeRowButton:(NSString *)aid glyph:(RBGlyph)glyph title:(NSString *)title tint:(UIColor *)tint target:(SEL)sel {
  UIButton *btn = [UIButton buttonWithType:UIButtonTypeSystem];
  btn.translatesAutoresizingMaskIntoConstraints = NO;
  btn.accessibilityIdentifier = aid;
  btn.contentHorizontalAlignment = UIControlContentHorizontalAlignmentLeading;
  [btn setImage:[RBGlyphImage(glyph, 18, 1.9) imageWithRenderingMode:UIImageRenderingModeAlwaysTemplate]
       forState:UIControlStateNormal];
  [btn setTitle:[NSString stringWithFormat:@"  %@", title] forState:UIControlStateNormal];
  btn.tintColor = tint;
  [btn setTitleColor:tint forState:UIControlStateNormal];
  btn.titleLabel.font = RBThemeFont(16, UIFontWeightRegular);
  btn.contentEdgeInsets = UIEdgeInsetsMake(0, 18, 0, 18);
  [btn addTarget:self action:sel forControlEvents:UIControlEventTouchUpInside];
  return btn;
}

- (void)attach {
  UIScrollView *sv = self.scrollView;
  if (!sv) return;

  UIView *card = RBThemeCard(16);
  card.accessibilityIdentifier = @"rb_msg_delete_sheet_card";
  card.backgroundColor = self.actionsCard.backgroundColor ?: RBThemeSecondaryFill();
  card.layer.borderWidth = 0;

  UIButton *multiBtn = [self makeRowButton:@"rb_msg_delete_multi"
                                     glyph:RBGlyphFilter
                                     title:RBL(@"多选", @"Select")
                                      tint:RBThemeTextPrimary()
                                    target:@selector(multiTapped)];
  UIView *div = [UIView new];
  div.translatesAutoresizingMaskIntoConstraints = NO;
  div.backgroundColor = RBThemeBorder();
  UIButton *singleBtn = [self makeRowButton:@"rb_msg_delete_single"
                                      glyph:RBGlyphTrash
                                      title:RBL(@"删除", @"Delete")
                                       tint:RBThemeDanger()
                                     target:@selector(singleTapped)];

  [card addSubview:multiBtn];
  [card addSubview:div];
  [card addSubview:singleBtn];

  CGFloat rowH = 46.0;
  CGFloat divH = 1.0 / UIScreen.mainScreen.scale;
  self.cardHeight = rowH * 2 + divH;

  [NSLayoutConstraint activateConstraints:@[
    [multiBtn.topAnchor constraintEqualToAnchor:card.topAnchor],
    [multiBtn.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],
    [multiBtn.trailingAnchor constraintEqualToAnchor:card.trailingAnchor],
    [multiBtn.heightAnchor constraintEqualToConstant:rowH],

    [div.topAnchor constraintEqualToAnchor:multiBtn.bottomAnchor],
    [div.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:50],
    [div.trailingAnchor constraintEqualToAnchor:card.trailingAnchor],
    [div.heightAnchor constraintEqualToConstant:divH],

    [singleBtn.topAnchor constraintEqualToAnchor:div.bottomAnchor],
    [singleBtn.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],
    [singleBtn.trailingAnchor constraintEqualToAnchor:card.trailingAnchor],
    [singleBtn.heightAnchor constraintEqualToConstant:rowH],
    [singleBtn.bottomAnchor constraintEqualToAnchor:card.bottomAnchor],
  ]];

  self.origContentInset = sv.contentInset;
  UIEdgeInsets inset = sv.contentInset;
  inset.bottom += self.cardHeight + 24.0;
  sv.contentInset = inset;

  if (self.reportCard && self.reportCard != self.actionsCard) {
    self.reportCard.transform = CGAffineTransformMakeTranslation(0, self.cardHeight + 12.0);
  }

  [sv addSubview:card];
  self.injectedCard = card;
  [self syncFrame];

  self.displayLink = [CADisplayLink displayLinkWithTarget:self selector:@selector(syncFrame)];
  [self.displayLink addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
}

- (void)syncFrame {
  UIScrollView *sv = self.scrollView;
  UIView *card = self.injectedCard;
  if (!sv || !card || !sv.window || !sv.superview) {
    [self detach];
    if (RBActiveSheetAttachment == self) RBActiveSheetAttachment = nil;
    return;
  }
  CGFloat x = 16.0;
  CGFloat w = MAX(200.0, sv.bounds.size.width - 32.0);
  CGFloat y = sv.contentSize.height + 12.0;
  if (self.actionsCard) {
    CGRect copyR = [self.actionsCard convertRect:self.actionsCard.bounds toView:sv];
    x = copyR.origin.x;
    if (copyR.size.width > 120) w = copyR.size.width;
    y = CGRectGetMaxY(copyR) + 12.0;
  }
  card.frame = CGRectMake(x, y, w, self.cardHeight);
  [card setNeedsLayout];
  [card layoutIfNeeded];
}

- (void)detach {
  [self.displayLink invalidate];
  self.displayLink = nil;
  if (self.reportCard) {
    self.reportCard.transform = CGAffineTransformIdentity;
  }
  if (self.scrollView && self.injectedCard) {
    self.scrollView.contentInset = self.origContentInset;
  }
  [self.injectedCard removeFromSuperview];
  self.injectedCard = nil;
}

- (void)multiTapped {
  NSString *aid = self.agentId;
  NSString *txt = self.touchedText;
  UIWindow *win = self.sheetWindow;
  RBSuppressAttachUntil = NSDate.date.timeIntervalSince1970 + 0.8;
  [self detach];
  if (RBActiveSheetAttachment == self) RBActiveSheetAttachment = nil;
  RBDismissUpstreamSheetThen(win, ^{
    RBStartMultiSelect(aid, txt);
  });
}

- (void)singleTapped {
  NSString *aid = self.agentId;
  NSString *txt = self.touchedText;
  UIWindow *win = self.sheetWindow;
  RBSuppressAttachUntil = NSDate.date.timeIntervalSince1970 + 0.8;
  [self detach];
  if (RBActiveSheetAttachment == self) RBActiveSheetAttachment = nil;
  RBDismissUpstreamSheetThen(win, ^{
    RBStartSingleDelete(aid, txt);
  });
}

@end

static void RBPollUpstreamSheet(void) {
  if (RBActiveInlineManager) {
    if (RBActiveSheetAttachment) {
      [RBActiveSheetAttachment detach];
      RBActiveSheetAttachment = nil;
    }
    return;
  }
  if (NSDate.date.timeIntervalSince1970 < RBSuppressAttachUntil) {
    return;
  }
  UIWindow *sheetWin = nil;
  UIScrollView *sv = nil;
  UIView *copyCard = nil;
  UIView *reportCard = nil;
  BOOL visible = RBFindUpstreamSheet(&sheetWin, &sv, &copyCard, &reportCard);
  if (!visible || !sheetWin || !sv) {
    if (RBActiveSheetAttachment) {
      [RBActiveSheetAttachment detach];
      RBActiveSheetAttachment = nil;
    }
    return;
  }
  if (RBActiveSheetAttachment && RBActiveSheetAttachment.scrollView == sv) {
    return;
  }
  [RBActiveSheetAttachment detach];
  RBActiveSheetAttachment = nil;

  NSString *agentId = RBCurrentActiveChatAgentId();
  if (!agentId.length) return;
  NSTimeInterval age = NSDate.date.timeIntervalSince1970 - RBLastTouchTimestamp;
  NSString *touched = (age <= 12.0) ? RBLastTouchedText : @"";

  RBSheetAttachment *att = [RBSheetAttachment new];
  att.sheetWindow = sheetWin;
  att.scrollView = sv;
  att.actionsCard = copyCard;
  att.reportCard = reportCard;
  att.agentId = agentId;
  att.touchedText = touched;
  [att attach];
  RBActiveSheetAttachment = att;
}

void RBInstallMessageDelete(void) {
  dispatch_async(dispatch_get_main_queue(), ^{
    if (RBSheetPollTimer) return;
    RBSheetPollTimer = [NSTimer scheduledTimerWithTimeInterval:0.18
                                                       repeats:YES
                                                         block:^(__unused NSTimer *t) {
      RBPollUpstreamSheet();
    }];
  });
}

#else

void RBInstallMessageDelete(void) {}
void RBMessageDeleteNoteTouch(id touches, id event) { (void)touches; (void)event; }

#endif
