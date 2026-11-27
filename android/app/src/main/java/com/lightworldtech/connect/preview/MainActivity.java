package com.lightworldtech.connect.preview;

import android.app.Activity;
import android.app.Dialog;
import android.os.Bundle;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Spinner;
import android.widget.ArrayAdapter;
import android.widget.AdapterView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

public final class MainActivity extends Activity {
    private static final int BG=0xff071722, CARD=0xff102c3b, TEXT=0xffeaf9ff,
        MUTED=0xffb4cbd8, MINT=0xff73eedc, BORDER=0xff345568;
    private JSONArray plans, hotspots;
    private LinearLayout root, content, navigation;
    private String filter="all", screen="plans";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        root=column();
        root.setBackgroundColor(BG);
        root.setOnApplyWindowInsetsListener((v,insets)-> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets safe=insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                v.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            } else {
                v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        setContentView(root);
        root.requestApplyInsets();
        try (InputStream input=getAssets().open("catalog.json"); ByteArrayOutputStream out=new ByteArrayOutputStream()) {
            byte[] buffer=new byte[4096]; int n;
            while ((n=input.read(buffer))!=-1) out.write(buffer,0,n);
            JSONObject catalog=new JSONObject(out.toString(StandardCharsets.UTF_8.name()));
            if (!catalog.getBoolean("demoOnly") || catalog.getInt("schemaVersion")!=1)
                throw new IllegalStateException("Invalid demo catalogue");
            plans=catalog.getJSONArray("plans"); hotspots=catalog.getJSONArray("hotspots");
        } catch (Exception e) {
            root.addView(text("Preview unavailable. Reinstall a verified development build.",20,TEXT,true));
            return;
        }
        if (state!=null) { filter=state.getString("filter","all"); screen=state.getString("screen","plans"); }
        render();
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        out.putString("filter",filter); out.putString("screen",screen);
        super.onSaveInstanceState(out);
    }

    private int dp(float value) { return Math.round(value*getResources().getDisplayMetrics().density); }
    private LinearLayout column() { LinearLayout x=new LinearLayout(this); x.setOrientation(LinearLayout.VERTICAL); return x; }
    private LinearLayout row() { LinearLayout x=new LinearLayout(this); x.setOrientation(LinearLayout.HORIZONTAL); x.setGravity(Gravity.CENTER_VERTICAL); return x; }
    private GradientDrawable shape(int fill,int radius,int stroke) {
        GradientDrawable d=new GradientDrawable(); d.setColor(fill); d.setCornerRadius(dp(radius));
        if(stroke!=0)d.setStroke(dp(1),stroke); return d;
    }
    private TextView text(String value,int size,int color,boolean bold) {
        TextView t=new TextView(this); t.setText(value); t.setTextSize(size); t.setTextColor(color);
        if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD); t.setLineSpacing(dp(3),1); return t;
    }
    private void space(LinearLayout parent,int size) { View v=new View(this); parent.addView(v,new LinearLayout.LayoutParams(1,dp(size))); }
    private void title(LinearLayout parent,String value,int size) { parent.addView(text(value,size,TEXT,true)); }
    private void detail(LinearLayout parent,String value) { parent.addView(text(value,14,MUTED,false)); }
    private Button button(String label,boolean primary,Runnable action) {
        Button b=new Button(this); b.setText(label); b.setAllCaps(false); b.setTextSize(14);
        b.setTextColor(primary?BG:TEXT); b.setTypeface(Typeface.DEFAULT,Typeface.BOLD);
        b.setMinHeight(dp(48)); b.setMinimumHeight(dp(48)); b.setPadding(dp(12),dp(8),dp(12),dp(8));
        b.setBackground(shape(primary?MINT:CARD,12,primary?0:BORDER));
        b.setOnClickListener(v->action.run()); return b;
    }
    private void equal(LinearLayout parent,Button b) {
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(0,dp(52),1);
        lp.setMargins(dp(3),0,dp(3),0); parent.addView(b,lp);
    }
    private LinearLayout panel(LinearLayout parent) {
        LinearLayout card=column(); card.setPadding(dp(16),dp(16),dp(16),dp(16));
        card.setBackground(shape(CARD,18,BORDER));
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);
        p.bottomMargin=dp(12); parent.addView(card,p); return card;
    }
    private static String money(int amount) { return String.format(Locale.US,"₵%,.2f",amount/100.0); }
    private static String duration(int hours) {
        if(hours==1)return "1 hour";
        if(hours%168==0)return (hours/168)+(hours==168?" week":" weeks");
        if(hours%24==0)return (hours/24)+" days"; return hours+" hours";
    }
    private void render() {
        root.removeAllViews();
        LinearLayout header=column(); header.setPadding(dp(20),dp(15),dp(20),dp(12));
        header.addView(text("LIGHTWORLD CONNECT",13,MINT,true));
        header.addView(text("Development preview • Ghana",12,MUTED,false));
        root.addView(header);
        ScrollView scroll=new ScrollView(this); scroll.setFillViewport(true);
        content=column(); content.setPadding(dp(20),dp(8),dp(20),dp(18));
        scroll.addView(content); root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        navigation=row(); navigation.setPadding(dp(10),dp(8),dp(10),dp(8));
        navigation.setBackgroundColor(CARD);
        equal(navigation,button("Plans",screen.equals("plans"),()->{screen="plans";render();}));
        equal(navigation,button("Wi-Fi",screen.equals("wifi"),()->{screen="wifi";render();}));
        equal(navigation,button("Account",screen.equals("account"),()->{screen="account";render();}));
        root.addView(navigation);
        if(screen.equals("wifi")) showWifi();
        else if(screen.equals("account")) showAccount();
        else showPlans();
    }
    private void showPlans() {
        title(content,"Your internet.\nYour freedom.",32);
        space(content,8); detail(content,"One account. More ways online. Explore sample eSIM and Wi-Fi plans.");
        space(content,14);
        LinearLayout notice=panel(content);
        notice.addView(text("DEMO ONLY",12,MINT,true));
        detail(notice,"No live data, payment, connected hotspot or eSIM activation.");
        LinearLayout filters=row();
        equal(filters,button("All",filter.equals("all"),()->{filter="all";render();}));
        equal(filters,button("Wi-Fi",filter.equals("wifi"),()->{filter="wifi";render();}));
        equal(filters,button("eSIM",filter.equals("esim"),()->{filter="esim";render();}));
        content.addView(filters); space(content,16);
        for(int i=0;i<plans.length();i++) {
            JSONObject plan=plans.optJSONObject(i); if(plan==null)continue;
            String channel=plan.optString("channel");
            if(!filter.equals("all")&&!filter.equals(channel))continue;
            LinearLayout card=panel(content);
            card.addView(text(channel.equals("wifi")?"WI-FI PASS":"MOBILE eSIM",12,MINT,true));
            space(card,5); title(card,plan.optString("name"),23);
            detail(card,plan.optString("description")); space(card,12);
            String quota=plan.isNull("quotaGb")?"Time-based":plan.optInt("quotaGb")+" GB";
            detail(card,quota+"  •  "+duration(plan.optInt("durationHours")));
            space(card,8); card.addView(text(money(plan.optInt("amountPesewas")),28,MINT,true));
            space(card,10); card.addView(button("Preview selection",true,()->checkout(plan)));
        }
    }
    private void showWifi() {
        title(content,"Wi-Fi pilot network",29); space(content,8);
        detail(content,"Illustrative sites only. These routers are not installed or connected."); space(content,16);
        for(int i=0;i<hotspots.length();i++) {
            JSONObject site=hotspots.optJSONObject(i); if(site==null)continue;
            LinearLayout card=panel(content); title(card,site.optString("name"),19);
            detail(card,site.optString("city")+" • Pilot not installed");
        }
        content.addView(button("Explore Wi-Fi passes",true,()->{filter="wifi";screen="plans";render();}));
    }
    private void showAccount() {
        title(content,"My account",29); space(content,12);
        LinearLayout card=panel(content); title(card,"Customer access not open",20);
        detail(card,"This offline development preview cannot register users, sign in, save orders or store personal information.");
        space(content,12); content.addView(button("Back to plans",true,()->{screen="plans";render();}));
    }
    private void checkout(JSONObject plan) {
        Dialog dialog=new Dialog(this);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        ScrollView scroll=new ScrollView(this); LinearLayout box=column();
        box.setPadding(dp(20),dp(20),dp(20),dp(20)); box.setBackground(shape(CARD,20,BORDER)); scroll.addView(box);
        box.addView(text("ILLUSTRATIVE CHECKOUT",12,MINT,true)); space(box,7);
        title(box,plan.optString("name"),24); detail(box,"No payment or activation.");
        space(box,16);
        final int[] quantity={1};
        LinearLayout step=row(); TextView count=text("1",21,TEXT,true); count.setGravity(Gravity.CENTER);
        TextView total=text(money(plan.optInt("amountPesewas")),27,MINT,true);
        TextView result=text("",14,TEXT,false); result.setVisibility(View.GONE);
        Runnable refresh=()->{count.setText(String.valueOf(quantity[0])); total.setText(money(quantity[0]*plan.optInt("amountPesewas")));result.setVisibility(View.GONE);};
        Button minus=button("−",false,()->{if(quantity[0]>1){quantity[0]--;refresh.run();}});
        Button plus=button("+",false,()->{if(quantity[0]<5){quantity[0]++;refresh.run();}});
        minus.setContentDescription("Decrease quantity"); plus.setContentDescription("Increase quantity");
        equal(step,minus); step.addView(count,new LinearLayout.LayoutParams(0,dp(48),1));equal(step,plus);
        box.addView(step); space(box,12);
        final Spinner sites=new Spinner(this);
        boolean wifi=plan.optString("channel").equals("wifi");
        if(wifi) {
            detail(box,"Illustrative hotspot"); String[] names=new String[hotspots.length()];
            for(int i=0;i<names.length;i++)names[i]=hotspots.optJSONObject(i).optString("name");
            ArrayAdapter<String> adapter=new ArrayAdapter<>(this,android.R.layout.simple_spinner_item,names);
            adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
            sites.setAdapter(adapter); sites.setContentDescription("Illustrative hotspot");
            sites.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener(){
                public void onItemSelected(AdapterView<?> p,View v,int position,long id){result.setVisibility(View.GONE);}
                public void onNothingSelected(AdapterView<?> p){result.setVisibility(View.GONE);}
            });
            box.addView(sites,new LinearLayout.LayoutParams(-1,dp(52)));
        }
        space(box,12); detail(box,"Illustrative total"); box.addView(total); space(box,14);
        box.addView(button("Preview — no payment",true,()->{
            String site=wifi?"\n"+sites.getSelectedItem():"";
            result.setText("Preview completed\n"+plan.optString("name")+" × "+quantity[0]+site+"\n"+money(quantity[0]*plan.optInt("amountPesewas"))+"\nNOT PAID OR ACTIVATED. No order or account created.");
            result.setVisibility(View.VISIBLE);
        }));
        space(box,12);box.addView(result);space(box,12);
        box.addView(button("Close",false,dialog::dismiss));
        dialog.setContentView(scroll);dialog.show();
        Window w=dialog.getWindow();if(w!=null){
            w.setBackgroundDrawableResource(android.R.color.transparent);
            w.setLayout(Math.min(getResources().getDisplayMetrics().widthPixels-dp(32),dp(480)),-2);
        }
    }
}
