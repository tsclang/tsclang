#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t v; } Box;

int main(void) {
    TSC_INIT();
    Box *a = tsc_arc_alloc(sizeof(Box));
    a->v = 1;
    Box *w = a;
    tsc_out_bool(w != NULL);
    tsc_out_ch('\n');
    tsc_out_bool(a == NULL);
    tsc_out_ch('\n');
    tsc_arc_release(a);
    return 0;
}
