using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// Only this window's client bitmap. No desktop capture or system input.
partial class Operator {
    [StructLayout(LayoutKind.Sequential)] struct Rect {public int left,top,right,bottom;}
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h,out Rect r);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h,IntPtr dc,uint flags);
    [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr h,Point point,uint flags);
    [DllImport("user32.dll")] static extern int MapWindowPoints(IntPtr a,IntPtr b,ref Point pt,uint n);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flag);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    static Bitmap Snapshot(IntPtr h){
        Rect r;
        if(!GetClientRect(h,out r)||r.right<30||r.bottom<30||r.right>8192||r.bottom>8192||(long)r.right*r.bottom>20000000)throw new Exception();
        using(var full=new Bitmap(r.right,r.bottom,PixelFormat.Format24bppRgb)){
            using(var g=Graphics.FromImage(full)){
                var dc=g.GetHdc();
                try{if(!PrintWindow(h,dc,1))throw new Exception("Print unavailable");}finally{g.ReleaseHdc(dc);}
            }
            double scale=Math.Min(1,Math.Min(1280.0/r.right,900.0/r.bottom));
            var bmp=new Bitmap(full,Math.Max(1,(int)(r.right*scale)),Math.Max(1,(int)(r.bottom*scale)));
            var color=bmp.GetPixel(0,0);
            for(int y=0;y<bmp.Height;y+=8)for(int x=0;x<bmp.Width;x+=8)
                if(bmp.GetPixel(x,y)!=color)return bmp;
            bmp.Dispose();throw new Exception("No visible render");
        }
    }
    static string Encode(Bitmap bmp){
        using(var stream=new MemoryStream()){
            bmp.Save(stream,ImageFormat.Jpeg);
            if(stream.Length>1200000)throw new Exception();
            return Convert.ToBase64String(stream.ToArray());
        }
    }
    static bool Preview(Bitmap bmp,string title,string explanation,string button){
        using(var f=new Form{Text=title,Width=960,Height=700,StartPosition=FormStartPosition.CenterScreen,MinimizeBox=false,TopMost=true}){
            var box=new PictureBox{Image=bmp,Dock=DockStyle.Fill,SizeMode=PictureBoxSizeMode.Zoom,BackColor=Color.FromArgb(18,24,27)};
            var info=new Label{Text=explanation,Dock=DockStyle.Top,Height=60,Padding=new Padding(12)};
            var actions=new FlowLayoutPanel{Dock=DockStyle.Bottom,Height=52,Padding=new Padding(6),FlowDirection=FlowDirection.RightToLeft};
            var cancel=new Button{Text="Cancel",AutoSize=true,DialogResult=DialogResult.Cancel};
            var ok=new Button{Text=button,AutoSize=true,DialogResult=DialogResult.OK};
            actions.Controls.Add(cancel);actions.Controls.Add(ok);
            f.Controls.Add(box);f.Controls.Add(info);f.Controls.Add(actions);
            f.CancelButton=cancel;f.AcceptButton=cancel;f.ActiveControl=cancel;
            return f.ShowDialog()==DialogResult.OK;
        }
    }
    static Point ScalePoint(IntPtr h,int x,int y){
        Rect r;
        if(x<0||x>=1000||y<0||y>=1000||!GetClientRect(h,out r))throw new Exception();
        return new Point(x*r.right/1000,y*r.bottom/1000);
    }
    static void Dispatch(IntPtr root,int pid,string op,Point start,Point end){
        IntPtr h=root;
        for(int level=0;level<16;level++){
            var child=ChildWindowFromPointEx(h,start,7);
            if(child==IntPtr.Zero||child==h)break;
            MapWindowPoints(h,child,ref start,1);MapWindowPoints(h,child,ref end,1);h=child;
        }
        Action<uint,int,Point> send=(msg,flags,pt)=>{
            int owner;GetWindowThreadProcessId(h,out owner);
            IntPtr result;
            if(owner!=pid||GetAncestor(h,2)!=root||!IsWindowEnabled(h)||!IsWindowVisible(h)||
               SendMessageTimeout(h,msg,new IntPtr(flags),new IntPtr((pt.Y<<16)|(pt.X&65535)),2,900,out result)==IntPtr.Zero)throw new Exception();
        };
        if(op=="scrollUp"||op=="scrollDown"){
            MapWindowPoints(h,IntPtr.Zero,ref start,1);
            send(0x20a,(op=="scrollUp"?120:-120)<<16,start);return;
        }
        if(op=="rightClick"){send(0x204,2,start);send(0x205,0,start);return;}
        if(op!="click"&&op!="doubleClick"&&op!="drag")throw new Exception();
        send(0x201,1,start);
        try{
            if(op=="drag")for(int i=1;i<=16;i++){
                send(0x200,1,new Point(start.X+(end.X-start.X)*i/16,start.Y+(end.Y-start.Y)*i/16));
            }
        }finally{send(0x202,0,op=="drag"?end:start);}
        if(op=="doubleClick"){send(0x203,1,start);send(0x202,0,start);}
    }
    static bool PickGesture(Bitmap bmp,string title,Request req){
        using(var f=new Form{Text=title,Width=960,Height=700,StartPosition=FormStartPosition.CenterScreen,TopMost=true}){
            var box=new PictureBox{Image=bmp,Dock=DockStyle.Fill,SizeMode=PictureBoxSizeMode.Zoom,Cursor=Cursors.Cross,BackColor=Color.FromArgb(18,24,27)};
            var top=new FlowLayoutPanel{Dock=DockStyle.Top,Height=46,Padding=new Padding(6)};
            var choice=new ComboBox{DropDownStyle=ComboBoxStyle.DropDownList};
            choice.Items.AddRange(new object[]{"click","doubleClick","rightClick","drag","scrollUp","scrollDown"});
            choice.SelectedIndex=0;
            top.Controls.Add(choice);
            top.Controls.Add(new Label{Text="Choose a point or drag between two points. Review before applying.",AutoSize=true,Padding=new Padding(4)});
            f.Controls.Add(box);f.Controls.Add(top);
            Func<Point,Point> coord=pt=>{
                double scale=Math.Min((double)box.ClientSize.Width/bmp.Width,(double)box.ClientSize.Height/bmp.Height);
                double w=scale*bmp.Width,h=scale*bmp.Height;
                return new Point((int)Math.Floor(1000*(pt.X-(box.ClientSize.Width-w)/2)/w),(int)Math.Floor(1000*(pt.Y-(box.ClientSize.Height-h)/2)/h));
            };
            var start=new Point(-1,-1);
            var area=new Rectangle(0,0,1000,1000);
            box.MouseDown+=(s,e)=>{if(e.Button==MouseButtons.Left)start=coord(e.Location);};
            box.MouseUp+=(s,e)=>{
                var end=coord(e.Location);
                if(e.Button!=MouseButtons.Left||!area.Contains(start)||!area.Contains(end))return;
                req.action=choice.SelectedItem.ToString();req.x=start.X;req.y=start.Y;req.toX=end.X;req.toY=end.Y;
                f.DialogResult=DialogResult.OK;
            };
            f.KeyPreview=true;f.KeyDown+=(s,e)=>{if(e.KeyCode==Keys.Escape)f.Close();};
            return f.ShowDialog()==DialogResult.OK;
        }
    }
    static object Visual(Request req,Process p,IntPtr handle){
        using(var b=Snapshot(handle)){
            var data=Encode(b);
            Rect r;if(!GetClientRect(handle,out r))throw new Exception();
            var key=Hash(req.window+"|"+r.right+"|"+r.bottom+"|"+data);
            var title="Nucleas - "+Clean(Title(handle));
            if(req.mode=="preview"){
                if(!Preview(b,title,"Share this exact image with Nucleas and its configured vision model for one suggestion. Cancel if any sensitive information, security checks or private content are visible.","Share once"))return new {cancelled=true};
                return new {image="data:image/jpeg;base64,"+data,key};
            }
            if(req.mode=="manual"){
                if(!PickGesture(b,title,req))return new {cancelled=true};
                req.layout=key;req.mode="point";
            }
            if(req.mode!="point"||req.layout!=key)throw new Exception();
            var a=ScalePoint(handle,req.x,req.y);var z=ScalePoint(handle,req.toX,req.toY);
            using(var g=Graphics.FromImage(b))using(var pen=new Pen(Color.Red,4)){
                int x=req.x*b.Width/1000,y=req.y*b.Height/1000;
                g.DrawEllipse(pen,x-12,y-12,24,24);
                if(req.action=="drag"){
                    pen.EndCap=System.Drawing.Drawing2D.LineCap.ArrowAnchor;
                    g.DrawLine(pen,x,y,req.toX*b.Width/1000,req.toY*b.Height/1000);
                }
            }
            if(!Preview(b,title,"Review the red target. This action affects the real application. Cancel if the target or effect is unclear.","Allow "+req.action))return new {cancelled=true};
            using(var check=Snapshot(handle)){
                Rect current;
                if(!GetClientRect(handle,out current)||current.right!=r.right||current.bottom!=r.bottom||Encode(check)!=data||!Eligible(p,handle)||Key(p,handle)!=req.window)throw new Exception();
            }
            Dispatch(handle,p.Id,req.action,a,z);
            return new {applied=true};
        }
    }
}
