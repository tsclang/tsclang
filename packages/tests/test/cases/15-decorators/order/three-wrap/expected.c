#include "runtime.h"

typedef struct { int _dummy; } Svc;

static void Svc_run_inner(const Svc *self) {
    (void)self;
    tsc_out_str("run\n");
}

static void Svc_run_C(const Svc *self) {
    tsc_out_str("C-before\n");
    Svc_run_inner(self);
    tsc_out_str("C-after\n");
}

static void Svc_run_B(const Svc *self) {
    tsc_out_str("B-before\n");
    Svc_run_C(self);
    tsc_out_str("B-after\n");
}

static void Svc_run(const Svc *self) {
    tsc_out_str("A-before\n");
    Svc_run_B(self);
    tsc_out_str("A-after\n");
}

int main(void) {
    TSC_INIT();
    Svc s = {0};
    Svc_run(&s);
    return 0;
}
