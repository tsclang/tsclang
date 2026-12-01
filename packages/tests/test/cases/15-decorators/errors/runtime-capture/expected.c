#include "runtime.h"

typedef struct { int _dummy; } Svc;

static int32_t callCount = 0;

static void Svc_run_inner(const Svc *self) {
    (void)self;
    tsc_out_str("run\n");
}

static void Svc_run(const Svc *self) {
    callCount = (int32_t)((uint32_t)callCount + (uint32_t)1);
    Svc_run_inner(self);
}

int main(void) {
    TSC_INIT();
    Svc s = {0};
    Svc_run(&s);
    Svc_run(&s);
    tsc_out_i32(callCount);
    tsc_out_ch('\n');
    return 0;
}
