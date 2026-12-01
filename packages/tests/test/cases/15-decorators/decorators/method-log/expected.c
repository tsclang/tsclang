#include "runtime.h"

typedef struct { int _dummy; } Svc;

static void Svc_run_inner(const Svc *self) {
    (void)self;
    tsc_out_str("running\n");
}

static void Svc_run(const Svc *self) {
    tsc_out_str("before\n");
    Svc_run_inner(self);
    tsc_out_str("after\n");
}

int main(void) {
    TSC_INIT();
    Svc s = {0};
    Svc_run(&s);
    return 0;
}
