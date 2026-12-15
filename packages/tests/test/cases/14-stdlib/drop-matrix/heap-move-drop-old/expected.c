#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t v; } Box;

static Box Box_new(int32_t n) {
    Box self = {0};
    self.v = n;
    return self;
}

void _tsc_main(void) {
    Box *_heap_0 = (Box *)tsc_malloc(sizeof(Box));
    *_heap_0 = Box_new(1);
    Box *a = _heap_0;
    Box *_heap_1 = (Box *)tsc_malloc(sizeof(Box));
    *_heap_1 = Box_new(2);
    Box *b = _heap_1;
    if (b != NULL) { tsc_free(b); }
    b = a;
    a = NULL;
    tsc_out_i32(b->v);
    tsc_out_ch('\n');
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_heap());
    if (b != NULL) { tsc_free(b); }
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
