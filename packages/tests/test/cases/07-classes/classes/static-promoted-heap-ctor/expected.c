#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t value; } Boxed;

static Boxed Boxed_new(int32_t v) {
    Boxed self = {0};
    self.value = v;
    return self;
}

static Boxed *box = NULL;

int32_t get(void) {
    return box->value;
}

void _tsc_main(void) {
    tsc_out_i32(get());
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    Boxed *_heap_0 = (Boxed *)tsc_malloc(sizeof(Boxed));
    *_heap_0 = Boxed_new(7);
    box = _heap_0;
    _tsc_main();
    return 0;
}
