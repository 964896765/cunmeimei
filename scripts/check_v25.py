"""V0.25 source integrity checks; runtime and WeChat acceptance are separate."""
from pathlib import Path
import json, hashlib, copy
root=Path(__file__).resolve().parents[1]
baseline=json.loads((root/'scripts/v24-baseline.json').read_text(encoding='utf-8'))
for name,digest in baseline.items():
    data=(root/name).read_bytes()
    if name=='miniprogram/app.json':
        # Normalize the approved app additions before checking the historical hash.
        current=json.loads(data)
        expected={('window','navigationBarBackgroundColor'):'#FBF8FA',('window','backgroundColor'):'#FBF8FA',('tabBar','color'):'#6D6671',('tabBar','selectedColor'):'#973454',('tabBar','backgroundColor'):'#FFFFFF'}
        original={('window','navigationBarBackgroundColor'):'#F7F9F8',('window','backgroundColor'):'#F7F9F8',('tabBar','color'):'#8A9691',('tabBar','selectedColor'):'#176B5B',('tabBar','backgroundColor'):'#FFFFFF'}
        normalized=copy.deepcopy(current)
        # V1 login explicitly adds privacy checking and the confirmed product name.
        assert current['__usePrivacyCheck__'] is True
        del normalized['__usePrivacyCheck__']
        assert current['window']['navigationBarTitleText']=='青方睐村美美'
        normalized['window']['navigationBarTitleText']='同城生活'
        # Only the explicitly requested curved bottom border requires custom rendering.
        assert current['tabBar']['custom'] is True
        del normalized['tabBar']['custom']
        # Explicitly requested, user-triggered city/map GPS; no other permission is added.
        assert current['permission']=={'scope.userLocation':{'desc':'用于定位当前城市及地图位置'}}
        assert current['requiredPrivateInfos']==['getLocation']
        del normalized['permission']
        del normalized['requiredPrivateInfos']
        added=['pages/search/index','pages/categories/index','pages/map/index',
               'pages/publish-form/index','pages/drafts/index','pages/verification/index','pages/information/index','pages/commerce/index','pages/industry/index','pages/login/index','pages/legal/index','pages/business/index','pages/memorial/index',
               'pages/reports/index']
        assert current['pages'][-len(added):]==added,'Unexpected added page routes'
        normalized['pages']=current['pages'][:-len(added)]
        components=['feedback-state','status-badge','search-bar','upload-progress','privacy-mask',
                    'confirm-dialog','bottom-sheet','brand-scene','publication-confirmation']
        assert normalized.pop('usingComponents')=={
            name:f'/components/{name}/index' for name in components
        },'Unexpected global components'
        assert normalized.pop('subPackages')==[
            {'root':'category-art','name':'category-art','pages':['entry/index']},
            {'root':'charity','name':'charity','pages':['index']},
        ],'Unexpected subpackages'
        assert normalized.pop('preloadRule')=={
            'pages/publish/index':{'network':'all','packages':['category-art']}
        },'Unexpected package preload'
        for (section,key),value in expected.items():
            assert current[section][key]==value,f'{section}.{key}: unexpected palette color'
            normalized[section][key]=original[(section,key)]
        data=(json.dumps(normalized,ensure_ascii=False,indent=2)+'\n').encode('utf-8')
    assert hashlib.sha256(data).hexdigest()==digest,name
assert len(list((root/'backend/migrations').glob('*.sql')))>=5
app=json.loads((root/'miniprogram/app.json').read_text(encoding='utf-8'))
assert len(app['pages'])==15+len(added)
assert [t['text'] for t in app['tabBar']['list']]==['首页','发现','发布','消息','我的']
assert json.loads((root/'backend/package.json').read_text(encoding='utf-8'))['version']=='0.25.0'
print(f'PASS: original 15 pages/five tabs retained; {len(added)} approved routes and two subpackages; migrations 001-005 unchanged')
