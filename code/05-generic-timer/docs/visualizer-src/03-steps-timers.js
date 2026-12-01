
S({ph:3, code:"bl log_step(4, 7)", loc:"main.c step4_physical_timers", desc:"STEP 4：两个物理定时器中断——CNTPS 用 CVAL，CNTP 用 TVAL。", logs:[L.blank(), L.step(4,7,"物理定时器中断（CNTPS 用 CVAL + CNTP 用 TVAL）")]});
S({ph:3, code:"msr cntps_cval_el1, cntpct+20000; msr cntps_ctl_el1, #1", loc:"main.c step4", desc:"安全物理定时器 CNTPS：CVAL 设绝对触发时间（当前物理计数 + 20000），CTL.ENABLE=1。到期向 GIC 断言 INTID 29。", w:{cntps_cval:0x393e2, cntps_ctl:1, x0:0x393e2}, logs:[L.ln("[INFO]","安全物理定时器 CNTPS 已使能（CVAL，INTID 29）")]});
S({ph:3, code:"msr cntp_tval_el0, #40000; msr cntp_ctl_el0, #1", loc:"main.c step4", desc:"非安全 EL1 物理定时器 CNTP：TVAL 设相对 40000 tick，CTL.ENABLE=1。到期断言 INTID 30。", w:{cntp_tval:40000, cntp_ctl:1, x1:40000}, logs:[L.ln("[INFO]","非安全物理定时器 CNTP 已使能（TVAL，INTID 30）")]});
S({ph:3, code:"msr daifclr, #7", loc:"main.c step4", desc:"解除 FIQ/IRQ/SError 屏蔽，允许 FIQ 送达 EL3。", w:{daif:0}});
S({ph:3, hw:true, code:"【硬件】CNTPS 到期 → GIC 断言 FIQ 29", loc:"generic timer + GIC", desc:"CNTPS 的 CVAL <= 物理计数，定时器把 INTID 29 拉高。它是 Group 0 电平中断，GIC 通过 GICC_CTLR.FIQEn=1 以 FIQ 送给 EL3。硬件查 VBAR_EL3 +0x300（当前 EL + SP_ELx 的 FIQ 槽）。", w:{active:29, cntps_ctl:5, irq_count:1}, ev:{kind:"fiq", vec:0x300, irq:29, cause:"CNTPS 到期（INTID 29）"}});
S({ph:3, code:"b fiq_handler → fiq_handler_c()（INTID 29）", loc:"vector_table.S / main.c fiq_handler_c", desc:"FIQ 处理器读 GICC_IAR 得到 INTID=29，打印后把 CNTPS 的 CTL 清 0（清 ENABLE，清掉电平中断），最后写 GICC_EOIR 结束中断。", w:{cntps_ctl:0, active:null}, logs:[L.ln("[FIQ]","Received INTID 29 (Secure Physical Timer)")]});
S({ph:3, hw:true, code:"【硬件】CNTP 到期 → GIC 断言 FIQ 30", loc:"generic timer + GIC", desc:"CNTP 的 CVAL（= 写 TVAL 时计数 + 40000）到达，断言 INTID 30，同样以 FIQ 送入 EL3。", w:{active:30, cntp_ctl:5, irq_count:2}, ev:{kind:"fiq", vec:0x300, irq:30, cause:"CNTP 到期（INTID 30）"}});
S({ph:3, code:"b fiq_handler → fiq_handler_c()（INTID 30）", loc:"vector_table.S / main.c fiq_handler_c", desc:"处理器读 IAR=30，打印并禁用 CNTP，写 EOIR。", w:{cntp_ctl:0, active:null}, logs:[L.ln("[FIQ]","Received INTID 30 (Non-secure EL1 Physical Timer)")]});
S({ph:3, code:"bl log_line(\"[OK]\", ...)", loc:"main.c step4", desc:"两个物理定时器中断都已完成。", logs:[L.ln("[OK]","两个物理定时器中断均验证完成（INTID 29 + 30）")]});

S({ph:4, code:"bl log_step(5, 7)", loc:"main.c step5_virtualization", desc:"STEP 5：定时器虚拟化——CNTVOFF_EL2 偏移 + CNTV 虚拟定时器。", logs:[L.blank(), L.step(5,7,"定时器虚拟化（CNTVOFF_EL2 + 虚拟定时器 CNTV）")]});
S({ph:4, code:"mrs x0, cntpct_el0; mrs x1, cntvct_el0", loc:"main.c step5", desc:"设偏移前先读一次物理/虚拟计数：此时 CNTVOFF_EL2=0，二者相等（差值只是两次读之间走过的 tick）。", w:{cntpct:0x60f95, cntvct:0x61113, x0:0x60f95, x1:0x61113}, logs:[
  L.ln("[REG]","设置前 CNTPCT = 0x0000000000060f95"),
  L.ln("[REG]","设置前 CNTVCT = 0x0000000000061113"),
  L.ln("[REG]","设置前差值 = 0xfffffffffffffe82")
]});
S({ph:4, code:"msr cntvoff_el2, #0x10000; isb", loc:"main.c write_cntvoff", desc:"写 CNTVOFF_EL2=0x10000（约 1.05ms）：虚拟计数从此 = 物理计数 − 偏移。ISB 保证后续虚拟计数读取按新偏移解释。", w:{cntvoff:0x10000}, logs:[L.ln("[REG]","CNTVOFF_EL2 = 0x0000000000010000")]});
S({ph:4, code:"mrs x2, cntpct_el0; mrs x3, cntvct_el0", loc:"main.c step5", desc:"再读物理/虚拟计数：差值 ≈ 0x10000。它比 0x10000 略小，是因为先读物理、后读虚拟，虚拟读数里又多走了几百 tick。", w:{cntpct:0x65d07, cntvct:0x55e6a, x2:0x65d07, x3:0x55e6a}, logs:[
  L.ln("[REG]","设置后 CNTPCT = 0x0000000000065d07"),
  L.ln("[REG]","设置后 CNTVCT = 0x0000000000055e6a"),
  L.ln("[REG]","设置后差值 = 0x000000000000fe9d"),
  L.ln("[INFO]","虚拟计数 = 物理计数 - CNTVOFF_EL2（差值回到 offset）")
]});
S({ph:4, code:"while(read_cntpct()-p0g<0x10000){}; write_cntvoff(off+gap)", loc:"main.c step5", desc:"模拟“vCPU 被切走”：忙等让物理计数前进 0x10000 tick（墙钟在走），再把这段累加进 CNTVOFF_EL2，于是虚拟计数在这段空档几乎不前进——只算运行时间。", w:{cntpct:0x75d07, cntvct:0x55e7c, cntvoff:0x20000}, logs:[
  L.ln("[REG]","空档:物理前进 = 0x0000000000010000"),
  L.ln("[REG]","空档:虚拟前进 = 0x0000000000000012"),
  L.ln("[REG]","CNTVOFF_EL2(追加后) = 0x0000000000020000"),
  L.ln("[INFO]","空档里物理计数走了 0x10000 tick，但 CNTVOFF 同步追加，虚拟计数几乎不动——只算运行时间")
]});
S({ph:4, code:"msr cntv_cval_el0, cntvct+200000; msr cntv_ctl_el0, #1", loc:"main.c step5", desc:"用虚拟计数驱动 EL1 虚拟定时器 CNTV：CVAL = CNTVCT + 200000（≈3.2ms），ENABLE=1。回读可见 CVAL 已填成 CNTVCT+200000、CTL 的 ENABLE=1、ISTATUS=0（尚未到期）；CVAL−设时CNTVCT 恰为 200000 tick。", w:{cntv_cval:0x86bbc, cntv_ctl:1, x4:0x86bbc}, logs:[L.ln("[INFO]","虚拟定时器 CNTV 已使能（CVAL=CNTVCT+200000，INTID 27）"),L.ln("[REG]","CNTV_CVAL_EL0 = 0x0000000000086bbc"),L.ln("[REG]","CNTV_CTL_EL0 = 0x0000000000000001"),L.ln("[REG]","CVAL-设时CNTVCT(tick) = 0x0000000000030d40"),L.ln("[INFO]","CVAL = 设值时 CNTVCT + 200000；距触发约 200000 tick ≈ 3.2ms（CNTFRQ=62.5MHz）")]});
S({ph:4, hw:true, code:"【硬件】CNTV 到期 → GIC 断言 FIQ 27", loc:"generic timer + GIC", desc:"CNTV 的 CVAL <= 虚拟计数，断言 INTID 27（EL1 虚拟定时器 PPI），以 FIQ 送入 EL3。", w:{active:27, cntv_ctl:5, irq_count:3}, ev:{kind:"fiq", vec:0x300, irq:27, cause:"CNTV 到期（INTID 27）"}});
S({ph:4, code:"b fiq_handler → fiq_handler_c()（INTID 27）", loc:"vector_table.S / main.c fiq_handler_c", desc:"读 IAR=27，打印并禁用 CNTV，写 EOIR。", w:{cntv_ctl:0, active:null}, logs:[L.ln("[FIQ]","Received INTID 27 (EL1 Virtual Timer)")]});
S({ph:4, code:"bl log_line(\"[OK]\", ...)", loc:"main.c step5", desc:"虚拟定时器中断验证完成。", logs:[L.ln("[OK]","虚拟定时器中断验证完成（INTID 27）")]});

S({ph:5, code:"bl log_step(6, 7)", loc:"main.c step6_external_timer", desc:"STEP 6：外部定时器——SBSA GWDT（外部 MMIO 看门狗/定时器），通过控制帧编程、以 SPI 中断投递。", logs:[L.blank(), L.step(6,7,"外部定时器（SBSA GWDT：MMIO + SPI）")]});
S({ph:5, code:"mov x7, #0x1fcc; movk x7, #0xf00, lsl #16; ldr w0, [x7]", loc:"main.c gwdt_ctl_read(GWDT_W_IIDR) → 反汇编", desc:"GWDT 控制帧基址 0x0F001000，W_IIDR 偏移 0xFCC → 地址 0x0F001FCC。编译器先把地址装进 x7（mov+movk），再 ldr w0,[x7]；AArch64 的 ldr 不能直接带 64 位立即地址。读到 0x1043b。", w:{x7:0x0F001FCC, x0:0x1043b, gwdt_iidr:0x1043b}, logs:[L.ln("[REG]","GWDT_W_IIDR = 0x000000000001043b")]});
S({ph:5, code:"sub x2, x7, #0xfc4; mov w4, #0x2d00; movk w4, #0x131, lsl #16; str w4, [x2]; str wzr, [x2, #4]", loc:"main.c step6（GWDT_WOR/WORU）→ 反汇编", desc:"x2 = 0x0F001FCC − 0xFC4 = 0x0F001008（GWDT_WOR）；w4 = 0x01312D00 = 20,000,000，写入 WOR，再写 WORU=0。默认 1GHz 下约 20ms。", w:{x2:0x0F001008, x4:20000000, gwdt_wor:20000000}});
S({ph:5, code:"mov w3, #1; stur w3, [x2, #-8]", loc:"main.c step6（GWDT_WCS=1）→ 反汇编", desc:"x2 − 8 = 0x0F001000（GWDT_WCS）；写入 EN=1 启动 GWDT。到期后先置 WS0 并把中断线拉高（SPI 10 → INTID 42）。", w:{x3:1, gwdt_wcs:1}, logs:[L.ln("[INFO]","GWDT 已使能（control 0x0f001000 / refresh 0x0f000000，SPI 10 -> INTID 42）")]});
S({ph:5, hw:true, code:"【硬件】GWDT 到期 → SPI 10 → INTID 42", loc:"GWDT（外部 MMIO）", desc:"外部定时器到期，GIC 以共享外设中断 SPI 10（INTID 42）送入 EL3。注意它不在 PPI 范围，GIC 使能用的是 GICD_ISENABLER1。", w:{active:42, irq_count:4}, ev:{kind:"fiq", vec:0x300, irq:42, cause:"GWDT 到期（INTID 42，SPI）"}});
S({ph:5, code:"b fiq_handler → fiq_handler_c()（INTID 42）", loc:"vector_table.S / main.c fiq_handler_c", desc:"读 IAR=42，写 WCS=0 清 ENABLE、撤销 WS0 电平中断，写 EOIR。", w:{gwdt_wcs:0, active:null}, logs:[L.ln("[FIQ]","Received INTID 42 (SBSA GWDT External Timer)")]});
S({ph:5, code:"bl log_line(\"[OK]\", ...)", loc:"main.c step6", desc:"外部定时器中断验证完成。", logs:[L.ln("[OK]","外部定时器中断验证完成（INTID 42）")]});

S({ph:6, code:"bl log_step(7, 7)", loc:"main.c step7_event_stream", desc:"STEP 7：事件流——先关事件流、用 CNTPS 看门狗兜底，再开事件流看 WFE 被谁唤醒。", logs:[L.blank(), L.step(7,7,"事件流（CNTKCTL_EL1.EVNTEN + WFE 唤醒）")]});
S({ph:6, code:"mrs x0, cntkctl_el1; msr cntkctl_el1, xzr", loc:"main.c step7", desc:"保存原 CNTKCTL_EL1 并关闭事件流（EVNTEN=0）。", w:{cntkctl:0, wd_hits:0}});
S({ph:6, hw:true, code:"wfe（事件流关闭，靠 CNTPS 看门狗唤醒）", loc:"main.c wfe_with_watchdog", desc:"WFE 没有事件可等，只能睡到 CNTPS 看门狗（WATCHDOG_TICKS=2,000,000 tick，62.5MHz 下≈32ms）到期，FIQ 29 把它叫醒；实测 2,013,226 略大，是因为还包含 FIQ 入口、handler 的串口打印和 eret 返回。", w:{active:29, cntps_ctl:1, wd_hits:1, irq_count:5, wfe_mode:2, wfe_delta:2013226}, ev:{kind:"fiq", vec:0x300, irq:29, cause:"WFE 看门狗（CNTPS）"}});
S({ph:6, code:"b fiq_handler → fiq_handler_c()（INTID 29 看门狗）", loc:"main.c fiq_handler_c", desc:"看门狗 FIQ：禁用 CNTPS、计一次看门狗命中。", w:{cntps_ctl:0, active:null}, logs:[L.ln("[FIQ]","Received INTID 29 (Secure Physical Timer)")]});
S({ph:6, code:"bl log_line(\"[EVT]\", ...)", loc:"main.c step7", desc:"事件流关闭时，WFE 只能靠看门狗唤醒——间隔约 2,013,226 tick。", logs:[L.ln("[EVT]","事件流关闭：WFE 靠看门狗唤醒，间隔 = 2013226 tick，INTID29 次数 = 1")]});
S({ph:6, code:"msr cntkctl_el1, #(1<<2)|(10<<4)", loc:"main.c event_stream_set", desc:"打开事件流：EVNTEN(bit2)=1，EVNTI(bit7:4)=10，EVNTDIR(bit3)=0。EVNTI=10 选中 bit10；EVNTDIR=0 只取 0→1 跳变，所以事件间隔是 2^11=2048 tick（若两种跳变都算才是 2^10=1024）。", w:{cntkctl:0xa4, x0:0xa4}, logs:[
  L.ln("[REG]","CNTKCTL_EL1 = 0x00000000000000a4"),
  L.ln("[INFO]","EVNTEN=1，EVNTI=10：计数 bit10 变化时产生事件")
]});
S({ph:6, hw:true, code:"wfe（事件流开启）→ 事件流唤醒 #1", loc:"CNTKCTL 事件流 + WFE", desc:"WFE 被事件流自行唤醒，远早于 2,000,000 tick 看门狗，且没有 INTID 29。QEMU TCG 用虚拟时钟近似调度，实测间隔与理论 2048 有偏差。", w:{wfe_mode:1, wfe_delta:2885, evt_wakes:1, x1:2885}, logs:[L.ln("[EVT]","事件流开启：WFE 唤醒 #1，间隔 = 2885 tick（事件流）")]});
S({ph:6, hw:true, code:"wfe → 事件流唤醒 #2", loc:"CNTKCTL 事件流 + WFE", desc:"第 2 次 WFE 同样被事件流唤醒。", w:{wfe_mode:1, wfe_delta:337, evt_wakes:2, x1:337}, logs:[L.ln("[EVT]","事件流开启：WFE 唤醒 #2，间隔 = 337 tick（事件流）")]});
S({ph:6, hw:true, code:"wfe → 事件流唤醒 #3", loc:"CNTKCTL 事件流 + WFE", desc:"第 3 次 WFE 同样被事件流唤醒。", w:{wfe_mode:1, wfe_delta:714, evt_wakes:3, x1:714}, logs:[L.ln("[EVT]","事件流开启：WFE 唤醒 #3，间隔 = 714 tick（事件流）")]});
S({ph:6, hw:true, code:"wfe → 事件流唤醒 #4", loc:"CNTKCTL 事件流 + WFE", desc:"第 4 次 WFE 同样被事件流唤醒；4 次都没有看门狗 FIQ 参与。", w:{wfe_mode:1, wfe_delta:304, evt_wakes:4, x1:304}, logs:[L.ln("[EVT]","事件流开启：WFE 唤醒 #4，间隔 = 304 tick（事件流）")]});
S({ph:6, code:"msr cntkctl_el1, x0（恢复）", loc:"main.c step7", desc:"恢复原 CNTKCTL_EL1（关闭事件流）。", w:{cntkctl:0}, logs:[L.ln("[OK]","事件流自行唤醒 4/4 次，均早于 2000000 tick 看门狗")]});

S({ph:7, code:"bl log_banner(\"全部验证完成\")", loc:"main.c main", desc:"收尾。所有验证都已完成。", w:{done:1}, logs:[L.blank(), L.banner("========== 全部验证完成 (计数器 + CVAL/TVAL + 物理/虚拟定时器 + 外部定时器 + 事件流) =========="), L.blank()]});
S({ph:7, hw:true, code:"wfe; b（无限循环）", loc:"main.c main", desc:"真实程序在 WFE 循环里挂起（QEMU 中按 Ctrl-C 退出）。可视化到此为止。"});
