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
    Box *h = _heap_0;
    Box *_heap_1 = (Box *)tsc_malloc(sizeof(Box));
    *_heap_1 = Box_new(2);
    if (h != NULL) { tsc_free(h); }
    h = _heap_1;
    tsc_out_i32(h->v);
    tsc_out_ch('\n');
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_heap());
    if (h != NULL) { tsc_free(h); }
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
