// page.stars is a byte. The first points belong to the site's navigation;
// remaining points are distant stars. The lower page repeats a lighter field.
export function skyStarCounts(value:number|undefined,navigationSlots:number){
  const total=value===undefined?120:Number.isFinite(value)?Math.min(255,Math.max(0,Math.trunc(value))):0
  const navigation=Math.min(total,navigationSlots),distant=total-navigation
  return {total,navigation,distant,below:Math.min(72,Math.floor(distant/2))}
}
