const names=["heart","layers","hand","clock","user","users","coins","checklist","alert","message","edit","search","ledger","receipt","expense","refund","building","calendar","chart","file","box","info","filter","route","receiptGreen","refundWarm"];
const columns=8;
const positions=Object.fromEntries(names.map((name,index)=>[name,'left:'+(-100*(index%columns))+'%;top:'+(-100*Math.floor(index/columns))+'%']));
Component({
 properties:{
  name:{type:String,value:'heart',observer(name){this.setData({position:positions[name]||positions.heart});}},
  size:{type:Number,value:33}
 },
 data:{position:positions.heart}
});
