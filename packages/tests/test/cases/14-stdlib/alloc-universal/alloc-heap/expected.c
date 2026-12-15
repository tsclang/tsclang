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
    *_heap_0 = Box_new(41);
    Box *b = _heap_0;
    tsc_out_f64((double)(b->v + 1));
    tsc_out_ch('\n');
    if (b != NULL) { tsc_free(b); }
    b = NULL;
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_heap());
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
