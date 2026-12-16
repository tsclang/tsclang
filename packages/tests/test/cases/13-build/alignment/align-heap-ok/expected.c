#include "runtime.h"
#include <stdlib.h>

typedef struct __attribute__((aligned(16))) { float x; float y; float z; float w; } Vec4;

void _tsc_main(void) {
    Vec4 *_heap_0 = (Vec4 *)tsc_malloc(sizeof(Vec4));
    *_heap_0 = (Vec4){0};
    Vec4 *v = _heap_0;
    tsc_out_f64((double)v->x);
    tsc_out_ch('\n');
    if (v != NULL) { tsc_free(v); }
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
