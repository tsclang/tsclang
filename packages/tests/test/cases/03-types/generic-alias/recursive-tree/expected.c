#include "runtime.h"

typedef struct Tree_i32 Tree_i32;
typedef struct { Tree_i32 *data; size_t length; size_t capacity; } Array_Tree_i32;

struct Tree_i32 { int32_t value; Array_Tree_i32 kids; };

int main(void) {
    TSC_INIT();
    Tree_i32 leaf = { .value = 1, .kids = (Array_Tree_i32){.data = NULL, .length = 0, .capacity = 0} };
    tsc_out_i32(leaf.value);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)leaf.kids.length);
    tsc_out_ch('\n');
    return 0;
}
