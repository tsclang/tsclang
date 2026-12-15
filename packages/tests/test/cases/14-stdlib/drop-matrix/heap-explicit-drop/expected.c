#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t value; } Item;

static Item Item_new(int32_t v) {
    Item self = {0};
    self.value = v;
    return self;
}

void work(void) {
    Item *_heap_0 = (Item *)tsc_malloc(sizeof(Item));
    *_heap_0 = Item_new(42);
    Item *it = _heap_0;
    tsc_out_i32(it->value);
    tsc_out_ch('\n');
    if (it != NULL) { tsc_free(it); }
    it = NULL;
}

void _tsc_main(void) {
    work();
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_heap());
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
