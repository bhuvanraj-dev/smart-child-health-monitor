#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(ChildWidgetBridge, NSObject)

RCT_EXTERN_METHOD(saveWidgetPayload:(NSString *)jsonPayload
                  apiBaseUrl:(NSString *)apiBaseUrl
                  accessToken:(NSString * _Nullable)accessToken
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(reloadWidgets:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

@end
