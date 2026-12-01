#include "runtime.h"

typedef struct { int _dummy; } Svc;

static Svc Svc_create_inner(void) {
    tsc_out_str("create\n");
    return (Svc){0};
}

static Svc Svc_create() {
    tsc_out_str("log\n");
    return Svc_create_inner();
}

int main(void) {
    TSC_INIT();
    Svc_create();
    return 0;
}
