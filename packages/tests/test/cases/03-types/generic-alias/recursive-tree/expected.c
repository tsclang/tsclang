#include "runtime.h"

typedef struct Tree_i32 Tree_i32;
typedef struct { Tree_i32 *data; size_t length; size_t capacity; } Array_Tree_i32;
struct Tree_i32 { int32_t value; Array_Tree_i32 kids; };

#define tsc_array_free_Tree_i32(arr) do { Array_Tree_i32 *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Tree_i32_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)

static void Tree_i32_free(Tree_i32 *self) {
    if (!self) return;
    tsc_array_free_Tree_i32(&self->kids);
}

int main(void) {
    TSC_INIT();
    Tree_i32 leaf = { .value = 1, .kids = (Array_Tree_i32){.data = NULL, .length = 0, .capacity = 0} };
    tsc_out_i32(leaf.value);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)leaf.kids.length);
    tsc_out_ch('\n');
    Tree_i32_free(&leaf);
    return 0;
}
