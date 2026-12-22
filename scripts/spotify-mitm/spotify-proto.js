// Generated from YuXilong/surge-modules js/spotify-proto.js (schema + processMapObj verbatim).
// Source: https://github.com/YuXilong/surge-modules (v=20261207-product-state)
// Upstream数据来源: app2smile/rules spotify-proto.js. 改字段请对照上游更新。
const protobuf = require("protobufjs");

const spotifyJson = {"options":{"java_package":"com.smile.spotify.model"},"nested":{"BootstrapResponse":{"oneofs":{"ucsResponse":{"oneof":["ucsResponseV0"]},"trialsFacadeResponse":{"oneof":["trialsFacadeResponseV1"]}},"fields":{"ucsResponseV0":{"type":"UcsResponseWrapperV0","id":2},"trialsFacadeResponseV1":{"type":"TrialsFacadeResponseWrapperV1","id":3}}},"UcsResponseWrapperV0":{"oneofs":{"result":{"oneof":["success","error"]}},"fields":{"success":{"type":"UcsResponseWrapperSuccess","id":1},"error":{"type":"UcsResponseWrapperError","id":2}}},"UcsResponseWrapperSuccess":{"fields":{"customization":{"type":"UcsResponseWrapper","id":1}}},"UcsResponseWrapperError":{"fields":{"errorCode":{"type":"int32","id":1},"message":{"type":"string","id":2},"logId":{"type":"string","id":3}}},"TrialsFacadeResponseWrapperV1":{"oneofs":{"result":{"oneof":["success","error"]}},"fields":{"success":{"type":"TrialsFacadeResponseWrapperSuccess","id":1},"error":{"type":"TrialsFacadeResponseWrapperError","id":2}}},"TrialsFacadeResponseWrapperError":{"fields":{"errorCode":{"type":"int32","id":1},"message":{"type":"string","id":2},"logId":{"type":"string","id":3}}},"TrialsFacadeResponseWrapperSuccess":{"fields":{"field1":{"type":"int32","id":1}}},"UcsResponseWrapper":{"oneofs":{"result":{"oneof":["success","error"]}},"fields":{"success":{"type":"UcsResponse","id":1},"error":{"type":"Error","id":2}}},"UcsResponse":{"oneofs":{"resolveResult":{"oneof":["resolveSuccess","resolveError"]},"accountAttributesResult":{"oneof":["accountAttributesSuccess","accountAttributesError"]}},"fields":{"resolveSuccess":{"type":"ResolveResponse","id":1},"resolveError":{"type":"Error","id":2},"accountAttributesSuccess":{"type":"AccountAttributesResponse","id":3},"accountAttributesError":{"type":"Error","id":4},"fetchTimeMillis":{"type":"int64","id":5}}},"ResolveResponse":{"fields":{"configuration":{"type":"Configuration","id":1}}},"Configuration":{"fields":{"configurationAssignmentId":{"type":"string","id":1},"fetchTimeMillis":{"type":"int64","id":2},"assignedValues":{"rule":"repeated","type":"AssignedValue","id":3},"policySnapshotId":{"type":"int64","id":4}}},"AssignedValue":{"oneofs":{"structuredValue":{"oneof":["boolValue","intValue","enumValue"]}},"fields":{"propertyId":{"type":"Identifier","id":1},"metadata":{"type":"Metadata","id":2},"boolValue":{"type":"BoolValue","id":3},"intValue":{"type":"IntValue","id":4},"enumValue":{"type":"EnumValue","id":5}}},"Identifier":{"fields":{"scope":{"type":"string","id":1},"name":{"type":"string","id":2}}},"Metadata":{"fields":{"policyId":{"type":"int64","id":1},"externalRealm":{"type":"string","id":2},"externalRealmId":{"type":"int64","id":3}}},"BoolValue":{"fields":{"value":{"type":"bool","id":1}}},"EnumValue":{"fields":{"value":{"type":"string","id":1}}},"IntValue":{"fields":{"value":{"type":"int32","id":1}}},"AccountAttributesResponse":{"fields":{"accountAttributes":{"keyType":"string","type":"AccountAttribute","id":1}}},"AccountAttribute":{"oneofs":{"value":{"oneof":["boolValue","longValue","stringValue"]}},"fields":{"boolValue":{"type":"bool","id":2},"longValue":{"type":"int64","id":3},"stringValue":{"type":"string","id":4}}},"Error":{"fields":{"errorCode":{"type":"int32","id":1},"errorMessage":{"type":"string","id":2}}}}};

const root = protobuf.Root.fromJSON(spotifyJson);

/** 解码→改写→编码。kind: "nebula" | "bootstrap" | "customize" */
function patchAttributes(kind, body) {
  if (kind === "nebula") {
    const type = root.lookupType("AccountAttributesResponse");
    const msg = type.decode(body);
    processMapObj(msg.accountAttributes);
    return type.encode(msg).finish();
  }
  if (kind === "bootstrap") {
    const type = root.lookupType("BootstrapResponse");
    const msg = type.decode(body);
    if (!msg.ucsResponseV0 || !msg.ucsResponseV0.success || !msg.ucsResponseV0.success.customization ||
        !msg.ucsResponseV0.success.customization.success) return body;
    processMapObj(msg.ucsResponseV0.success.customization.success.accountAttributesSuccess.accountAttributes);
    return type.encode(msg).finish();
  }
  if (kind === "customize") {
    const type = root.lookupType("UcsResponseWrapper");
    const msg = type.decode(body);
    if (!msg.success || !msg.success.accountAttributesSuccess) return body;
    processMapObj(msg.success.accountAttributesSuccess.accountAttributes);
    return type.encode(msg).finish();
  }
  return body;
}

function processMapObj(accountAttributesMapObj){
    // 码率和音质保留服务端原值；产品标识与播放器许可统一改写。
    // accountAttributesMapObj['is-eligible-premium-unboxing'] = {boolValue : true};
    // accountAttributesMapObj['feature-set-id-masked'] = {stringValue : 'dd6ef0c22c'};
    accountAttributesMapObj['smart-shuffle'] = {stringValue : 'AVAILABLE'};
    accountAttributesMapObj['is-euterpe'] = {boolValue : true};
    accountAttributesMapObj['has-audiobooks-subscription'] = {boolValue : true};
    accountAttributesMapObj['type'] = {stringValue : 'premium'};
    accountAttributesMapObj['product'] = {stringValue : 'premium'};
    accountAttributesMapObj['payments-initial-campaign'] = {stringValue : 'prepaid'};

    const expireDate = new Date();
    expireDate.setMonth(expireDate.getMonth() + 1);
    const endDateStr = expireDate.toISOString().split('.')[0] + "Z";
    accountAttributesMapObj['subscription-enddate'] = {stringValue : endDateStr};
    accountAttributesMapObj['social-session-free-tier'] = {boolValue : false};
    accountAttributesMapObj['can_use_superbird'] = {boolValue : true};
    accountAttributesMapObj['jam-social-session'] = {stringValue : 'EXPANDED'};
    accountAttributesMapObj['offline'] = {boolValue : true};
    accountAttributesMapObj['shuffle-algorithm'] = {stringValue : 'RANDOM'};
    accountAttributesMapObj['is-thalia'] = {boolValue : true};
    accountAttributesMapObj['shuffle'] = {boolValue : false};
    accountAttributesMapObj['is-pigeon'] = {boolValue : true};
    // 主页右下角的会员广告tab
    accountAttributesMapObj['nft-disabled'] = {stringValue : '1'};
    accountAttributesMapObj['libspotify'] = {boolValue : true};
    accountAttributesMapObj['unrestricted'] = {boolValue : true};
    accountAttributesMapObj['catalogue'] = {stringValue : 'premium'};
    accountAttributesMapObj['your-library-tags'] = {boolValue : true};
    accountAttributesMapObj['ads'] = {boolValue : false};
    accountAttributesMapObj['ab-ad-player-targeting'] = {boolValue : false};
    accountAttributesMapObj['ad-session-persistence'] = {boolValue : false};
    accountAttributesMapObj['on-demand'] = {boolValue : true};
    accountAttributesMapObj['name'] = {stringValue : 'Spotify Premium'};
    accountAttributesMapObj['loudness-levels'] = {stringValue : '1:-5.0,0.0,3.0:-2.0'};
    accountAttributesMapObj['product-expiry'] = {stringValue : endDateStr};
    accountAttributesMapObj['social-session'] = {boolValue : true};
    accountAttributesMapObj['pick-and-shuffle'] = {boolValue : false};
    accountAttributesMapObj['offline-backup'] = {stringValue : 'UNRESTRICTED'};
    accountAttributesMapObj['lyrics-offline'] = {boolValue : true};
    // accountAttributesMapObj['financial-product'] = {stringValue : 'pr:premium,tc:0,rt:v2_US_default_epay-digital-10-USD-1m_10.0_USD_default'};
    accountAttributesMapObj['financial-product'] = {stringValue : 'pr:premium,tc:0'};
    accountAttributesMapObj['streaming-rules'] = {stringValue : ''};
    accountAttributesMapObj['mixing-tools'] = {stringValue : 'EDIT'};
    accountAttributesMapObj['mobile'] = {boolValue : true};
    accountAttributesMapObj['player-license'] = {stringValue : 'premium'};
    accountAttributesMapObj['player-license-v2'] = {stringValue : 'premium'};
    // 决定customize是否有效 有的用户没有此属性
    accountAttributesMapObj['com.spotify.madprops.use.ucs.product.state'] = {boolValue : true};
    accountAttributesMapObj['com.spotify.madprops.delivered.by.ucs'] = {boolValue : true};
    console.log('account-state ' + JSON.stringify({
        type: accountAttributesMapObj['type'].stringValue,
        catalogue: accountAttributesMapObj['catalogue'].stringValue,
        product: accountAttributesMapObj['product'].stringValue,
        'player-license': accountAttributesMapObj['player-license'].stringValue,
        'player-license-v2': accountAttributesMapObj['player-license-v2'].stringValue,
        ads: accountAttributesMapObj['ads'].boolValue,
        'ab-ad-player-targeting': accountAttributesMapObj['ab-ad-player-targeting'].boolValue,
        'ad-session-persistence': accountAttributesMapObj['ad-session-persistence'].boolValue,
    }));
}

module.exports = { spotifyJson, processMapObj, patchAttributes, protobuf };
