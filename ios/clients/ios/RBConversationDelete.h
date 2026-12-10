#import <Foundation/Foundation.h>

#if TARGET_OS_IOS
#import <UIKit/UIKit.h>
#endif

NS_ASSUME_NONNULL_BEGIN

// Pure Foundation helpers (unit-tested on macOS without UIKit).
FOUNDATION_EXPORT NSArray<NSDictionary *> *RBConversationParseAgents(id _Nullable response);
FOUNDATION_EXPORT NSDictionary *_Nullable RBConversationMatchAgent(NSArray<NSDictionary *> *agents,
                                                                   NSString *_Nullable rowTitle,
                                                                   NSString *_Nullable rowPreview,
                                                                   NSString *_Nullable testIdHint);

#if TARGET_OS_IOS
FOUNDATION_EXPORT void RBEnsureConversationDeleteOnWindow(UIWindow *_Nullable window);
#endif

NS_ASSUME_NONNULL_END
